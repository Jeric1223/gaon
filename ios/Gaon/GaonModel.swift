import Foundation
import Observation
import UIKit

/// 폰 앱의 상태 전부. 맥의 폰 서버(WS /phone)에 붙어 snapshot으로 채우고 event로 갱신한다.
@MainActor @Observable
final class GaonModel {
    enum Link { case offline, connecting, online }

    private static let keyAccount = "device-key"
    private static let pairingDefaults = "gaon.pairing"
    private static let marksDefaults = "gaon.marks"

    private(set) var pairing: Pairing?
    private(set) var workspaces: [WorkspaceState] = []
    private(set) var link: Link = .offline
    /// 이 기기가 맥의 셸(터미널)을 쓸 수 있는지. 맥에서 링크를 만들 때 "터미널 허용"을 켠 기기만 true.
    private(set) var terminalAllowed = false
    /// 맥이 이 기기의 키를 거부했다(맥에서 연결을 해제했다). 다시 연결하기 전까지 화면이 알린다.
    private(set) var revoked = false
    /// gaon:// 주소로 앱이 열렸을 때. 사용자가 확인하기 전에는 연결하지 않는다.
    var incoming: IncomingLink?
    /// 연결에 성공한 횟수. 같은 맥에 다시 연결해도 화면이 알아챌 수 있게 센다.
    private(set) var pairCount = 0
    /// 채팅마다 어디까지 봤는지. 앱을 껐다 켜도 남는다.
    private(set) var marks = ReadMarks()
    private(set) var usage: UsageLimits?
    private(set) var usageAt: Date?
    /// 사용량을 물었고 아직 답이 없다.
    private(set) var usageAsked = false
    /// 응답 중에 입력해 둔 말. 응답이 끝나면 차례로 보낸다.
    private(set) var queue = SendQueue()
    /// 폰에서 연 터미널 화면(termId → 화면).
    private(set) var terminals: [String: TerminalScreen] = [:]
    /// 서버가 돌려준 명령 오류(phone.error). 화면이 읽고 지운다.
    var notice: String?

    @ObservationIgnored private var loop: Task<Void, Never>?
    @ObservationIgnored private var socket: URLSessionWebSocketTask?

    var isPaired: Bool { pairing != nil }

    init() {
        if let data = UserDefaults.standard.data(forKey: Self.pairingDefaults),
           let saved = try? JSONDecoder().decode(Pairing.self, from: data),
           Keychain.read(account: Self.keyAccount) != nil {
            pairing = saved
            if let data = UserDefaults.standard.data(forKey: Self.marksDefaults) { marks = (try? JSONDecoder().decode(ReadMarks.self, from: data)) ?? ReadMarks() }
        }
    }

    // MARK: 페어링

    /// 이미 다른 맥에 연결돼 있으면, 새 연결이 성공한 뒤에만 바꾼다.
    func pair(with link: PairLink) async throws {
        let got = try await PairClient.redeem(link, deviceName: UIDevice.current.name)
        try Keychain.save(got.key, account: Self.keyAccount)
        // 응답한 주소를 먼저 시도하도록 앞으로 보낸다.
        let hosts = [got.host] + link.hosts.filter { $0 != got.host }
        reset()
        let saved = Pairing(hosts: hosts, port: link.port)
        UserDefaults.standard.set(try? JSONEncoder().encode(saved), forKey: Self.pairingDefaults)
        pairing = saved
        pairCount += 1
        connect()
    }

    func unpair() {
        reset()
        Keychain.delete(account: Self.keyAccount)
        UserDefaults.standard.removeObject(forKey: Self.pairingDefaults)
        pairing = nil
    }

    /// 지금 맥에서 받은 것을 모두 비운다.
    private func reset() {
        disconnect()
        revoked = false
        workspaces = []
        terminalAllowed = false
        queue.clear()
        terminals = [:]
        usage = nil
        usageAt = nil
        usageAsked = false
        marks = ReadMarks()
        UserDefaults.standard.removeObject(forKey: Self.marksDefaults)
    }

    // MARK: 읽음

    func isUnread(_ chat: ChatState) -> Bool { marks.isUnread(chat) }

    func markRead(_ chat: ChatState) {
        guard marks.see(chat) else { return }
        saveMarks()
    }

    private func saveMarks() { UserDefaults.standard.set(try? JSONEncoder().encode(marks), forKey: Self.marksDefaults) }

    // MARK: 연결

    func connect() {
        guard loop == nil, let pairing, let key = Keychain.read(account: Self.keyAccount) else { return }
        loop = Task { [weak self] in
            var attempt = 0
            while !Task.isCancelled {
                guard let self else { return }
                let reached = await self.session(pairing: pairing, key: key)
                attempt = reached ? 0 : min(attempt + 1, 5)
                self.link = .offline
                try? await Task.sleep(for: .seconds(Double(1 << attempt)))
            }
        }
    }

    func disconnect() {
        loop?.cancel()
        loop = nil
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        link = .offline
    }

    /// 주소를 차례로 시도해 한 번 연결해 끊길 때까지 읽는다. 스냅샷을 한 번이라도 받았으면 true.
    private func session(pairing: Pairing, key: String) async -> Bool {
        var refused = false
        for host in pairing.hosts {
            guard !Task.isCancelled,
                  let url = URL(string: "ws://\(host.contains(":") ? "[\(host)]" : host):\(pairing.port)/phone") else { continue }
            var req = URLRequest(url: url, timeoutInterval: 5)
            req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
            let task = URLSession.shared.webSocketTask(with: req)
            socket = task
            link = .connecting
            task.resume()
            var reached = false
            while !Task.isCancelled, let msg = try? await task.receive() {
                guard case .string(let text) = msg,
                      let m = try? JSONDecoder().decode(WireServerMsg.self, from: Data(text.utf8)) else { continue }
                if !reached {
                    reached = true
                    link = .online
                    revoked = false
                    sendPushToken()
                }
                handle(m)
            }
            task.cancel(with: .goingAway, reason: nil)
            if reached { return true }
            if (task.response as? HTTPURLResponse)?.statusCode == 401 { refused = true }
        }
        if refused, !Task.isCancelled {
            revoked = true
            workspaces = []
        }
        return false
    }

    // MARK: 서버 → 폰

    func handle(_ m: WireServerMsg) {
        switch m.type {
        case "phone.snapshot":
            workspaces = (m.conns ?? []).flatMap { c in c.workspaces.map { Self.workspace(connId: c.connId, $0) } }
            terminalAllowed = m.terminal ?? false
            if marks.begin(workspaces.flatMap(\.chats)) { saveMarks() }
        case "phone.event":
            if let connId = m.connId, let msg = m.msg { apply(connId: connId, msg, at: m.at) }
        case "phone.error":
            notice = m.message
        default:
            break
        }
    }

    private static func workspace(connId: String, _ w: WireWorkspace) -> WorkspaceState {
        let chats = w.chats.map { c -> ChatState in
            var chat = ChatState(connId: connId, workspaceId: w.workspaceId, chatId: c.chatId)
            c.items.forEach { chat.apply($0) }
            chat.busy = c.busy
            chat.title = c.title
            chat.updatedAt = c.updatedAt
            chat.pending = c.pending.map { PendingPermission($0) }
            return chat
        }
        return WorkspaceState(connId: connId, workspaceId: w.workspaceId, name: w.name, chats: chats)
    }

    private func apply(connId: String, _ msg: WireEventMsg, at: Double?) {
        switch msg.type {
        case "workspace.ready", "workspace.closed", "chat.ready":
            sync() // 목록이 바뀌었다. 스냅샷을 다시 받는다.
        case "chat.event":
            guard let event = msg.event else { return }
            mutate(connId, msg) { $0.apply(event); $0.updatedAt = at ?? $0.updatedAt }
            if event.type == "done" { flushQueue(connId, msg) }
        case "chat.user":
            mutate(connId, msg) { $0.apply(WireItem(type: "user", text: msg.text)); $0.updatedAt = at ?? $0.updatedAt }
        case "chat.transcript":
            mutate(connId, msg) { chat in
                chat.items = []
                chat.busy = false
                (msg.items ?? []).forEach { chat.apply($0) }
                chat.busy = false
            }
        case "permission.request":
            guard let id = msg.id, let tool = msg.tool else { return }
            mutate(connId, msg) { $0.pending.append(PendingPermission(id: id, tool: tool, server: msg.server, input: msg.input)) }
        case "permission.done":
            guard let id = msg.id else { return }
            mutate(connId, msg) { $0.pending.removeAll { $0.id == id } }
        case "chat.title":
            mutate(connId, msg) { $0.title = msg.title }
        case "chat.closed":
            drop(connId, msg.workspaceId, msg.chatId)
        case "usage":
            usage = msg.claude
            usageAt = .now
            usageAsked = false
        case "term.data":
            guard let id = msg.termId, var screen = terminals[id] else { return } // 폰이 연 터미널만 그린다
            if msg.replay == true { screen.reset() }
            screen.append(msg.data ?? "")
            terminals[id] = screen
        case "term.exit":
            guard let id = msg.termId else { return }
            terminals[id]?.exited = true
        default:
            break
        }
    }

    private func drop(_ connId: String, _ workspaceId: String?, _ chatId: String?) {
        guard let wi = workspaces.firstIndex(where: { $0.connId == connId && $0.workspaceId == workspaceId }) else { return }
        workspaces[wi].chats.removeAll { $0.chatId == chatId }
    }

    /// 이벤트가 가리키는 채팅을 고친다. 모르는 채팅이면 스냅샷을 다시 받는다.
    private func mutate(_ connId: String, _ msg: WireEventMsg, _ change: (inout ChatState) -> Void) {
        guard let wid = msg.workspaceId, let cid = msg.chatId,
              let wi = workspaces.firstIndex(where: { $0.connId == connId && $0.workspaceId == wid }),
              let ci = workspaces[wi].chats.firstIndex(where: { $0.chatId == cid }) else { return sync() }
        change(&workspaces[wi].chats[ci])
    }

    // MARK: 폰 → 서버

    func workspaceState(_ key: String) -> WorkspaceState? { workspaces.first { $0.id == key } }

    func chat(_ key: String) -> ChatState? {
        workspaces.lazy.flatMap(\.chats).first { $0.id == key }
    }

    /// 맥이 가진 요금제 사용량을 묻는다. 맥이 모르면 답이 오지 않으므로 잠시 뒤 기다림을 거둔다.
    func askUsage() {
        guard link == .online, !usageAsked, let connId = workspaces.first?.connId else { return }
        usageAsked = true
        command(connId: connId, ["type": "usage.get"])
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(10))
            self?.usageAsked = false
        }
    }

    func sync() { write(["type": "phone.sync"]) }

    /// APNs 기기 토큰. AppDelegate가 받아 넘기며, 연결될 때마다 맥에 알려 둔다(맥이 앱이 꺼져 있을 때 푸시를 보낸다).
    var pushToken: String? {
        didSet { sendPushToken() }
    }

    private func sendPushToken() {
        guard link == .online, let t = pushToken else { return }
        write(["type": "phone.push", "token": t])
    }

    /// 응답 중이면 큐에 쌓고, 아니면 바로 보낸다.
    func send(_ text: String, in chat: ChatState) {
        if chat.busy { queue.enqueue(text, key: chat.id) } else { sendNow(text, in: chat) }
    }

    func dequeue(at index: Int, in chat: ChatState) { queue.remove(at: index, key: chat.id) }

    private func sendNow(_ text: String, in chat: ChatState) {
        command(chat, ["type": "chat.send", "text": text, "workspaceId": chat.workspaceId, "chatId": chat.chatId])
    }

    /// 응답이 끝난 채팅에 큐의 다음 말을 보낸다.
    private func flushQueue(_ connId: String, _ msg: WireEventMsg) {
        guard let wid = msg.workspaceId, let cid = msg.chatId,
              let chat = workspaces.first(where: { $0.connId == connId && $0.workspaceId == wid })?.chats.first(where: { $0.chatId == cid }),
              let next = queue.next(chat.id) else { return }
        sendNow(next, in: chat)
    }

    /// 새 채팅을 연다. 하니스는 claude로 고정(웹 기본값). 목록은 chat.ready로 다시 받는다.
    func openChat(in ws: WorkspaceState) {
        let chatId = "p" + UUID().uuidString.prefix(6).lowercased()
        command(connId: ws.connId, ["type": "chat.open", "harness": "claude", "workspaceId": ws.workspaceId, "chatId": chatId])
    }

    func closeChat(_ chat: ChatState) {
        command(chat, ["type": "chat.close", "workspaceId": chat.workspaceId, "chatId": chat.chatId])
        drop(chat.connId, chat.workspaceId, chat.chatId)
    }

    // MARK: 터미널

    static func termId(_ ws: WorkspaceState) -> String { "phone:\(ws.workspaceId)" }

    /// 워크스페이스 폴더에서 셸을 연다. 이미 떠 있으면 서버가 지난 출력을 다시 보내 준다.
    func openTerminal(in ws: WorkspaceState) {
        let id = Self.termId(ws)
        if terminals[id] == nil || terminals[id]?.exited == true { terminals[id] = TerminalScreen() }
        command(connId: ws.connId, ["type": "term.open", "termId": id, "workspaceId": ws.workspaceId, "cols": 60, "rows": 30])
    }

    func terminalInput(_ data: String, in ws: WorkspaceState) {
        command(connId: ws.connId, ["type": "term.input", "termId": Self.termId(ws), "data": data])
    }

    func closeTerminal(in ws: WorkspaceState) {
        command(connId: ws.connId, ["type": "term.close", "termId": Self.termId(ws)])
        terminals[Self.termId(ws)] = nil
    }

    func interrupt(_ chat: ChatState) {
        command(chat, ["type": "chat.interrupt", "workspaceId": chat.workspaceId, "chatId": chat.chatId])
    }

    /// answers: 질문 → 답(AskUserQuestion에만). nil이면 허용/거부만 보낸다.
    func answer(_ permission: PendingPermission, allow: Bool, answers: [String: String]? = nil, in chat: ChatState) {
        var msg: [String: Any] = ["type": "permission.answer", "id": permission.id, "allow": allow]
        if let answers { msg["answers"] = answers }
        command(chat, msg)
        guard let wi = workspaces.firstIndex(where: { $0.connId == chat.connId && $0.workspaceId == chat.workspaceId }),
              let ci = workspaces[wi].chats.firstIndex(where: { $0.chatId == chat.chatId }) else { return }
        workspaces[wi].chats[ci].pending.removeAll { $0.id == permission.id }
    }

    private func command(_ chat: ChatState, _ msg: [String: Any]) { command(connId: chat.connId, msg) }

    private func command(connId: String, _ msg: [String: Any]) {
        write(["type": "phone.cmd", "connId": connId, "msg": msg])
    }

    private func write(_ object: [String: Any]) {
        guard let socket, let data = try? JSONSerialization.data(withJSONObject: object),
              let text = String(data: data, encoding: .utf8) else { return }
        socket.send(.string(text)) { _ in }
    }
}
