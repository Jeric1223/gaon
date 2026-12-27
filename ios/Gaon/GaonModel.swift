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
    private static let draftsDefaults = "gaon.drafts"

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
    /// 채팅별로 쓰다 만 글과 붙여 둔 사진. 글만 앱을 껐다 켜도 남는다.
    private(set) var drafts = Drafts()
    private(set) var photos: [String: [OutgoingImage]] = [:]
    private(set) var goals: [GoalState] = []
    /// 연결마다 고를 수 있는 에이전트와 모델.
    private(set) var agents: [String: [AgentChoice]] = [:]
    /// 워크스페이스 id별 슬래시 명령.
    private(set) var commands: [String: [SlashCommand]] = [:]
    /// 펼쳐 본 도구의 입력과 결과(toolKey → 내용).
    private(set) var toolDetails: [String: ToolDetail] = [:]
    /// 폰에서 열어 달라고 했고 아직 목록에 없는 채팅.
    private(set) var opening: Set<String> = []
    /// 이 기기가 바뀐 파일을 볼 수 있는지. 맥에서 언제든 켜고 끈다.
    private(set) var changesAllowed = false
    /// 워크스페이스 키별 바뀐 파일과, 열어 본 파일의 diff(diffKey → 답).
    private(set) var changes: [String: ChangeList] = [:]
    private(set) var diffs: [String: DiffAnswer] = [:]
    /// 지금 보고 있는 터미널 화면(termId → 화면).
    private var terminals: [String: TerminalController] = [:]
    /// 서버가 돌려준 명령 오류(phone.error). 화면이 읽고 지운다.
    var notice: String?

    @ObservationIgnored private var loop: Task<Void, Never>?
    /// 스냅샷을 다시 받아도 없던 채팅.
    @ObservationIgnored private var unknown: Set<String> = []
    @ObservationIgnored private var socket: URLSessionWebSocketTask?

    var isPaired: Bool { pairing != nil }

    init() {
        if let data = UserDefaults.standard.data(forKey: Self.pairingDefaults),
           let saved = try? JSONDecoder().decode(Pairing.self, from: data),
           Keychain.read(account: Self.keyAccount) != nil {
            pairing = saved
            if let data = UserDefaults.standard.data(forKey: Self.marksDefaults) { marks = (try? JSONDecoder().decode(ReadMarks.self, from: data)) ?? ReadMarks() }
            if let data = UserDefaults.standard.data(forKey: Self.draftsDefaults) { drafts = (try? JSONDecoder().decode(Drafts.self, from: data)) ?? Drafts() }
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
        dropChanges()
        queue.clear()
        terminals = [:]
        usage = nil
        usageAt = nil
        usageAsked = false
        marks = ReadMarks()
        drafts = Drafts()
        photos = [:]
        goals = []
        agents = [:]
        commands = [:]
        toolDetails = [:]
        opening = []
        UserDefaults.standard.removeObject(forKey: Self.marksDefaults)
        UserDefaults.standard.removeObject(forKey: Self.draftsDefaults)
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
            // 기본 1MB로는 대화가 많은 스냅샷을 받지 못하고 끊긴다.
            task.maximumMessageSize = 64 * 1024 * 1024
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
            if m.changes == true { changesAllowed = true } else { dropChanges() }
            goals = (m.conns ?? []).flatMap { c in (c.goals ?? []).map { GoalState(connId: c.connId, goal: $0) } }
            agents = Dictionary((m.conns ?? []).map { ($0.connId, $0.agents ?? []) }, uniquingKeysWith: { $1 })
            unknown.subtract(workspaces.flatMap(\.chats).map(\.id))
            opening.subtract(workspaces.flatMap(\.chats).map(\.id))
            if marks.begin(workspaces.flatMap(\.chats)) { saveMarks() }
        case "phone.event":
            if let connId = m.connId, let msg = m.msg { apply(connId: connId, msg, at: m.at) }
        case "phone.error":
            notice = m.message
            opening = []
            sync()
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
            chat.harness = c.harness
            chat.model = c.model
            chat.effort = c.effort
            chat.pending = c.pending.map { PendingPermission($0) }
            return chat
        }
        return WorkspaceState(connId: connId, workspaceId: w.workspaceId, name: w.name, plain: w.plain ?? false, chats: chats)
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
            mutate(connId, msg) { $0.apply(WireItem(type: "user", text: msg.text, imageCount: msg.imageCount)); $0.updatedAt = at ?? $0.updatedAt }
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
        case "goal.update":
            if let g = msg.goal { goals = mergeGoal(goals, GoalState(connId: connId, goal: g)) }
        case "goal.list":
            for g in msg.goals ?? [] { goals = mergeGoal(goals, GoalState(connId: connId, goal: g)) }
        case "chat.settings":
            mutate(connId, msg) { $0.harness = msg.harness; $0.model = msg.settings?.model; $0.effort = msg.settings?.effort }
        case "chat.options":
            // 어느 에이전트의 모델인지는 그 채팅이 안다.
            guard let models = msg.models, !models.isEmpty,
                  let harness = workspaces.first(where: { $0.connId == connId && $0.workspaceId == msg.workspaceId })?.chats.first(where: { $0.chatId == msg.chatId })?.harness,
                  let i = agents[connId]?.firstIndex(where: { $0.id == harness }) else { return }
            agents[connId]?[i].models = models
        case "commands":
            if let w = msg.workspaceId { commands[w] = msg.list ?? [] }
        case "chat.tool":
            guard let w = msg.workspaceId, let c = msg.chatId, let id = msg.id else { return }
            toolDetails[Self.toolKey(ChatState.key(connId, w, c), id)] = ToolDetail(
                input: msg.input?.value.flatMap { describeInput($0, limit: 20_000) }, output: msg.output, hidden: msg.hidden ?? false, missing: msg.name == nil)
        case "usage":
            usage = msg.claude
            usageAt = .now
            usageAsked = false
        case "term.data":
            guard let id = msg.termId else { return }
            terminals[id]?.feed?(msg.data ?? "", msg.replay == true) // 보고 있는 터미널만 그린다. 다시 열면 맥이 지난 출력을 준다.
        case "term.exit":
            guard let id = msg.termId else { return }
            terminals[id]?.exited()
        case "changes":
            guard let w = msg.workspaceId else { return }
            changes["\(connId)|\(w)"] = ChangeList(repo: msg.repo ?? false, branch: msg.branch ?? "", files: msg.files ?? [], truncated: msg.truncated ?? false)
        case "changes.diff":
            guard let w = msg.workspaceId, let path = msg.path else { return }
            diffs["\(connId)|\(w)|\(path)"] = DiffAnswer(diff: msg.diff, error: msg.error)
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
              let ci = workspaces[wi].chats.firstIndex(where: { $0.chatId == cid }) else {
            // 맥의 비서가 연 채팅은 스냅샷에 없다. 이벤트마다 다시 묻지 않는다.
            if unknown.insert(ChatState.key(connId, msg.workspaceId ?? "", msg.chatId ?? "")).inserted { sync() }
            return
        }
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

    // MARK: 입력창

    func draft(_ chat: ChatState) -> String { drafts[chat] }

    func setDraft(_ text: String, in chat: ChatState) {
        guard drafts[chat] != text else { return }
        drafts[chat] = text
        UserDefaults.standard.set(try? JSONEncoder().encode(drafts), forKey: Self.draftsDefaults)
    }

    func photos(_ chat: ChatState) -> [OutgoingImage] { photos[chat.id] ?? [] }
    func addPhoto(_ image: OutgoingImage, in chat: ChatState) { photos[chat.id, default: []].append(image) }
    func removePhoto(_ id: UUID, in chat: ChatState) { photos[chat.id]?.removeAll { $0.id == id } }

    /// 쓴 글과 사진을 보낸다. 응답 중이면 대기열에 쌓는다. 연결이 끊겨 있으면 보내지 않고 입력창에 그대로 둔다.
    func sendDraft(in chat: ChatState) {
        let message = Outgoing(text: draft(chat).trimmingCharacters(in: .whitespacesAndNewlines), images: photos(chat))
        guard link == .online, !message.text.isEmpty || !message.images.isEmpty else { return }
        setDraft("", in: chat)
        photos[chat.id] = nil
        if chat.busy { queue.enqueue(message, key: chat.id) } else { sendNow(message, in: chat) }
    }

    func dequeue(at index: Int, in chat: ChatState) { queue.remove(at: index, key: chat.id) }

    /// 응답이 실패로 끝나면 대기열은 저절로 이어지지 않는다. 사용자가 눌러 다음 말을 보낸다.
    func sendQueued(in chat: ChatState) {
        guard link == .online, !chat.busy, let next = queue.next(chat.id) else { return }
        sendNow(next, in: chat)
    }

    private func sendNow(_ message: Outgoing, in chat: ChatState) {
        var msg: [String: Any] = ["type": "chat.send", "text": message.text, "workspaceId": chat.workspaceId, "chatId": chat.chatId]
        if !message.images.isEmpty { msg["images"] = message.images.map { ["data": $0.data.base64EncodedString(), "mediaType": $0.mediaType] } }
        command(chat, msg)
        // 맥의 답이 오기 전에 또 보내 거절되지 않게 응답 중으로 본다. 거절되면 스냅샷이 되돌린다.
        if let wi = workspaces.firstIndex(where: { $0.connId == chat.connId && $0.workspaceId == chat.workspaceId }),
           let ci = workspaces[wi].chats.firstIndex(where: { $0.id == chat.id }) { workspaces[wi].chats[ci].busy = true }
    }

    /// 응답이 끝난 채팅에 큐의 다음 말을 보낸다.
    private func flushQueue(_ connId: String, _ msg: WireEventMsg) {
        guard let wid = msg.workspaceId, let cid = msg.chatId,
              let chat = workspaces.first(where: { $0.connId == connId && $0.workspaceId == wid })?.chats.first(where: { $0.chatId == cid }),
              let next = queue.next(chat.id) else { return }
        sendNow(next, in: chat)
    }

    func askCommands(_ chat: ChatState) {
        command(chat, ["type": "commands.list", "workspaceId": chat.workspaceId])
    }

    // MARK: 도구

    static func toolKey(_ chatKey: String, _ toolId: String) -> String { "\(chatKey)|\(toolId)" }

    func askTool(_ toolId: String, in chat: ChatState) {
        command(chat, ["type": "chat.tool", "workspaceId": chat.workspaceId, "chatId": chat.chatId, "id": toolId])
    }

    // MARK: 채팅 열기와 모델

    /// 새 채팅을 열고 그 채팅의 키를 돌려준다. 목록은 chat.ready로 다시 받는다.
    @discardableResult
    func openChat(in ws: WorkspaceState, agent: String = "claude", settings: [String: String] = [:]) -> String {
        let chatId = "p" + UUID().uuidString.prefix(6).lowercased()
        var msg: [String: Any] = ["type": "chat.open", "harness": agent, "workspaceId": ws.workspaceId, "chatId": chatId]
        if !settings.isEmpty { msg["settings"] = settings }
        let key = ChatState.key(ws.connId, ws.workspaceId, chatId)
        opening.insert(key)
        command(connId: ws.connId, msg)
        return key
    }

    func models(for chat: ChatState) -> [ModelChoice] { agents[chat.connId]?.first { $0.id == chat.harness }?.models ?? [] }

    func configure(_ chat: ChatState, model: String?, effort: String?) {
        command(chat, ["type": "chat.configure", "workspaceId": chat.workspaceId, "chatId": chat.chatId, "settings": chatSettings(model: model, effort: effort, in: models(for: chat))])
    }

    // MARK: 목표

    /// action: pause, resume, stop.
    func control(_ goal: GoalState, _ action: String) {
        command(connId: goal.connId, ["type": "goal.\(action)", "goalId": goal.id])
    }

    func reply(_ goal: GoalState, _ text: String) {
        command(connId: goal.connId, ["type": "goal.reply", "goalId": goal.id, "text": text])
    }

    func closeChat(_ chat: ChatState) {
        command(chat, ["type": "chat.close", "workspaceId": chat.workspaceId, "chatId": chat.chatId])
        drop(chat.connId, chat.workspaceId, chat.chatId)
    }

    // MARK: 터미널

    static func termId(_ ws: WorkspaceState) -> String { "phone:\(ws.workspaceId)" }

    /// 터미널 화면이 나타났다. 크기를 알게 되면 셸을 열고, 이미 떠 있으면 맥이 지난 출력을 다시 보내 준다.
    func showTerminal(in ws: WorkspaceState, _ controller: TerminalController) {
        let id = Self.termId(ws)
        terminals[id] = controller
        controller.output = { [weak self] in self?.command(connId: ws.connId, ["type": "term.input", "termId": id, "data": $0]) }
        controller.act = { [weak self] action in
            switch action {
            case .open(let size):
                self?.command(connId: ws.connId, ["type": "term.open", "termId": id, "workspaceId": ws.workspaceId, "cols": size.cols, "rows": size.rows])
            case .resize(let size):
                self?.command(connId: ws.connId, ["type": "term.resize", "termId": id, "cols": size.cols, "rows": size.rows])
            }
        }
    }

    func hideTerminal(in ws: WorkspaceState, _ controller: TerminalController) {
        if terminals[Self.termId(ws)] === controller { terminals[Self.termId(ws)] = nil }
    }

    func closeTerminal(in ws: WorkspaceState) {
        command(connId: ws.connId, ["type": "term.close", "termId": Self.termId(ws)])
    }

    // MARK: 변경 보기

    static func diffKey(_ ws: WorkspaceState, _ path: String) -> String { "\(ws.id)|\(path)" }

    func askChanges(_ ws: WorkspaceState) {
        guard changesAllowed else { return }
        command(connId: ws.connId, ["type": "changes.list", "workspaceId": ws.workspaceId])
    }

    func askDiff(_ ws: WorkspaceState, _ path: String) {
        guard changesAllowed else { return }
        command(connId: ws.connId, ["type": "changes.diff", "workspaceId": ws.workspaceId, "path": path])
    }

    /// 맥에서 끄면 받아 둔 내용도 지운다.
    private func dropChanges() {
        changesAllowed = false
        changes = [:]
        diffs = [:]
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
