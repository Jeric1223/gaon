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
    private(set) var link: Link = .offline { didSet { if link != oldValue { linkChanged() } } }
    /// 붙어 있다가 끊긴 채 조금 지났다. 화면은 마지막 내용을 남기고 띠로 알린다(잠깐 끊긴 것은 알리지 않는다).
    private(set) var cut = false
    /// 주소를 모두 시도했지만 맥에 닿지 못했다. 다시 붙거나 다시 시도하기 전까지.
    private(set) var unreachable = false
    /// 맥에서 마지막으로 받은 시각.
    private(set) var heardAt: Date?
    /// 끊겼다가 다시 붙은 횟수(햅틱).
    private(set) var reconnects = 0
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
    /// 맥에 들어갔는지 아직 모르거나 들어가지 못한 메시지와, 응답이 끝나면 보낼 말. 앱을 껐다 켜도 남는다.
    private(set) var outbox = Outbox() { didSet { if outbox != oldValue { try? Self.outboxFile.save(outbox) } } }
    /// 채팅별로 쓰다 만 글과 붙여 둔 사진. 글만 앱을 껐다 켜도 남는다.
    private(set) var drafts = Drafts()
    private(set) var photos: [String: [OutgoingImage]] = [:] // stableKey별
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
    /// 이 기기가 권한 모드를 바꾸고 목표를 시작할 수 있는지. 맥에서 언제든 켜고 끈다.
    private(set) var controlAllowed = false
    /// 바뀐 파일(changesKey별)과, 열어 본 파일의 diff(diffKey별).
    private(set) var changes: [String: ChangeList] = [:]
    private(set) var diffs: [String: DiffAnswer] = [:]
    /// 다시 붙었지만 맥 창이 채팅을 여는 중일 때 받은 스냅샷과, 그만 기다릴 때를 재는 것.
    private var held: WireServerMsg?
    private var holdTimer: Task<Void, Never>?
    /// 지금 보고 있는 터미널 화면(termId → 화면).
    private var terminals: [String: TerminalController] = [:]
    /// 맥이 돌려준 명령 오류 가운데 보여 줄 화면이 따로 없는 것. 띠로 알리고 누르면 지운다.
    var notice: String?
    /// 보여 줄 화면이 있는 명령의 오류(명령 → 이유). 그 명령을 다시 보내면 지운다.
    private(set) var errors: [String: String] = [:]
    /// 마지막 목표 다듬기의 답.
    private(set) var refined: RefineAnswer?
    private static let ownScreen: Set<String> = ["changes.list", "changes.diff", "chat.tool", "chat.open", "term.open", "goal.refine"]

    @ObservationIgnored private var loop: Task<Void, Never>?
    /// 스냅샷을 다시 받아도 없던 채팅.
    @ObservationIgnored private var unknown: Set<String> = []
    @ObservationIgnored private var socket: URLSessionWebSocketTask?
    @ObservationIgnored private var cutTimer: Task<Void, Never>?
    /// 이번 연결에서 첫 스냅샷을 받았다.
    @ObservationIgnored private var synced = false
    private static let outboxFile = OutboxFile(url: URL.applicationSupportDirectory.appending(path: "outbox.json"))

    var isPaired: Bool { pairing != nil }

    init() {
        if let data = UserDefaults.standard.data(forKey: Self.pairingDefaults),
           let saved = try? JSONDecoder().decode(Pairing.self, from: data),
           Keychain.read(account: Self.keyAccount) != nil {
            pairing = saved
            if let data = UserDefaults.standard.data(forKey: Self.marksDefaults) { marks = (try? JSONDecoder().decode(ReadMarks.self, from: data)) ?? ReadMarks() }
            if let data = UserDefaults.standard.data(forKey: Self.draftsDefaults) { drafts = (try? JSONDecoder().decode(Drafts.self, from: data)) ?? Drafts() }
            outbox = Self.outboxFile.load()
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
        outbox = Outbox()
        heardAt = nil
        unreachable = false
        errors = [:]
        notice = nil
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
                // 끊고 새로 붙이는 중이면 새 연결의 상태를 건드리지 않는다.
                guard !Task.isCancelled else { return }
                self.link = .offline
                if reached { self.lost() } else { self.unreachable = !self.revoked }
                attempt = reached ? 0 : min(attempt + 1, 3)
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
        lost()
        cutTimer?.cancel()
        cutTimer = nil
        cut = false
    }

    /// 기다리지 않고 지금 다시 붙인다.
    func retry() {
        let shown = cut
        disconnect()
        cut = shown
        unreachable = false
        connect()
    }

    /// 당겨서 새로고침. 끊겨 있으면 다시 붙인다.
    func refresh() { if link == .online { sync() } else { retry() } }

    private func linkChanged() {
        if link == .online {
            cutTimer?.cancel()
            cutTimer = nil
            if cut { reconnects += 1 }
            cut = false
            unreachable = false
        } else if !cut, cutTimer == nil, heardAt != nil {
            cutTimer = Task { [weak self] in
                try? await Task.sleep(for: .seconds(1.5))
                guard !Task.isCancelled, let self else { return }
                self.cutTimer = nil
                self.cut = self.link != .online && !self.revoked
            }
        }
    }

    /// 연결이 끊겨 답을 받을 수 없게 된 것을 정리한다. 보이던 내용은 그대로 둔다.
    private func lost() {
        dropHeld()
        synced = false
        outbox.lost()
        usageAsked = false
        if !opening.isEmpty {
            opening = []
            errors["chat.open"] = "맥과 끊겨 채팅이 열렸는지 모릅니다. 다시 붙으면 채팅 목록에서 확인하세요."
        }
    }

    /// 답이 없는 소켓은 끊긴 줄 모르고 남는다(와이파이가 바뀌었거나 맥이 잠든 경우). 주기적으로 물어 끊는다.
    private nonisolated static func watch(_ task: URLSessionWebSocketTask) async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(15))
            guard !Task.isCancelled else { return }
            let alive = await withCheckedContinuation { c in
                let once = Once { c.resume(returning: $0) }
                task.sendPing { once($0 == nil) }
                DispatchQueue.global().asyncAfter(deadline: .now() + 15) { once(false) }
            }
            if !alive { return task.cancel(with: .goingAway, reason: nil) }
        }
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
            var beat: Task<Void, Never>?
            defer { beat?.cancel() }
            while !Task.isCancelled, let msg = try? await task.receive() {
                guard case .string(let text) = msg,
                      let m = try? JSONDecoder().decode(WireServerMsg.self, from: Data(text.utf8)) else { continue }
                if !reached {
                    reached = true
                    revoked = false
                    beat = Task.detached { await Self.watch(task) }
                }
                receive(m)
            }
            task.cancel(with: .goingAway, reason: nil)
            if reached { return true }
            if (task.response as? HTTPURLResponse)?.statusCode == 401 { refused = true }
        }
        if refused, !Task.isCancelled {
            revoked = true
            cut = false
            workspaces = []
            goals = []
            toolDetails = [:]
            controlAllowed = false
            dropChanges()
        }
        return false
    }

    // MARK: 서버 → 폰

    /// 맥 창이 지난 채팅을 다시 여는 동안에는 붙은 것으로 치지 않고 마지막 내용을 남긴다.
    private func receive(_ m: WireServerMsg) {
        if link != .online {
            if m.type == "phone.snapshot", windowComing(workspaces, m.conns ?? []) {
                held = m
                if holdTimer == nil {
                    holdTimer = Task { [weak self] in
                        try? await Task.sleep(for: .seconds(10))
                        guard !Task.isCancelled, let self, let last = self.held else { return }
                        self.online(last) // 더 기다려도 열리지 않는다. 있는 그대로 보인다.
                    }
                }
                return
            }
            if held != nil, m.type != "phone.snapshot" {
                if let t = m.msg?.type, ["workspace.ready", "chat.ready", "chat.transcript"].contains(t) { sync() }
                return
            }
        }
        online(m)
    }

    private func online(_ m: WireServerMsg) {
        dropHeld()
        if link != .online {
            link = .online
            sendPushToken()
        }
        heardAt = .now
        handle(m)
    }

    private func dropHeld() {
        held = nil
        holdTimer?.cancel()
        holdTimer = nil
    }

    func handle(_ m: WireServerMsg) {
        switch m.type {
        case "phone.snapshot":
            workspaces = (m.conns ?? []).flatMap { c in c.workspaces.map { Self.workspace(connId: c.connId, $0) } }
            terminalAllowed = m.terminal ?? false
            if m.changes == true { changesAllowed = true } else { dropChanges() }
            controlAllowed = m.control ?? false
            goals = (m.conns ?? []).flatMap { c in (c.goals ?? []).map { GoalState(connId: c.connId, goal: $0) } }
            agents = Dictionary((m.conns ?? []).map { ($0.connId, $0.agents ?? []) }, uniquingKeysWith: { $1 })
            unknown.subtract(workspaces.flatMap(\.chats).map(\.id))
            opening.subtract(workspaces.flatMap(\.chats).map(\.id))
            if marks.begin(workspaces.flatMap(\.chats)) { saveMarks() }
            if !synced { synced = true; verifySent() }
        case "phone.event":
            if let connId = m.connId, let msg = m.msg { apply(connId: connId, msg, at: m.at) }
        case "phone.error":
            if let id = m.sendId {
                outbox.fail(id, m.message ?? Outbox.notDelivered)
            } else if let cmd = m.cmd, Self.ownScreen.contains(cmd) {
                errors[cmd] = m.message
            } else {
                notice = m.message
            }
            // 예전 맥은 어떤 명령이 실패했는지 알려 주지 않는다.
            if m.cmd == nil || m.cmd == "chat.open" { opening = [] }
            sync()
        case "phone.sent":
            outbox.checked(asked: m.asked ?? [], entered: m.ids ?? [])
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
            chat.permissionMode = c.permissionMode
            chat.worktree = c.worktree ?? false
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
            outbox.entered(sendId: msg.sendId, fromPhone: msg.from == "phone", workspaceId: msg.workspaceId, chatId: msg.chatId, text: msg.text)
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
        case "goal.refine":
            if let id = msg.id { refined = RefineAnswer(id: id, text: msg.text, error: msg.error) }
        case "chat.settings":
            mutate(connId, msg) { $0.harness = msg.harness; $0.model = msg.settings?.model; $0.effort = msg.settings?.effort; $0.permissionMode = msg.settings?.permissionMode }
        case "chat.options":
            // 어느 에이전트의 것인지는 그 채팅이 안다.
            guard let harness = workspaces.first(where: { $0.connId == connId && $0.workspaceId == msg.workspaceId })?.chats.first(where: { $0.chatId == msg.chatId })?.harness,
                  let i = agents[connId]?.firstIndex(where: { $0.id == harness }) else { return }
            if let models = msg.models, !models.isEmpty { agents[connId]?[i].models = models }
            if let modes = msg.permissionModes { agents[connId]?[i].permissionModes = modes }
        case "commands":
            if let w = msg.workspaceId { commands[w] = msg.list ?? [] }
        case "chat.tool":
            guard let w = msg.workspaceId, let c = msg.chatId, let id = msg.id else { return }
            toolDetails[Self.toolKey(ChatState.key(connId, w, c), id)] = ToolDetail(
                input: msg.input?.value.flatMap { describeInput($0, limit: 20_000) }, output: msg.output, hidden: msg.hidden ?? false, missing: msg.name == nil)
        case "usage":
            usage = msg.claude.flatMap { $0.isEmpty ? nil : $0 }
            usageAt = .now
            usageAsked = false
        case "term.data":
            guard let id = msg.termId else { return }
            terminals[id]?.received(msg.data ?? "", replay: msg.replay == true) // 보고 있는 터미널만 그린다. 다시 열면 맥이 지난 출력을 준다.
        case "term.exit":
            guard let id = msg.termId else { return }
            terminals[id]?.exited()
        case "changes":
            guard let w = msg.workspaceId else { return }
            changes[Self.changesKey("\(connId)|\(w)", msg.chatId)] = ChangeList(repo: msg.repo ?? false, branch: msg.branch ?? "", files: msg.files ?? [], truncated: msg.truncated ?? false)
        case "changes.diff":
            guard let w = msg.workspaceId, let path = msg.path else { return }
            diffs[Self.diffKey("\(connId)|\(w)", msg.chatId, path)] = DiffAnswer(diff: msg.diff, error: msg.error)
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

    func workspaceState(_ key: String) -> WorkspaceState? { findKeyed(workspaces, key) }

    func chat(_ key: String) -> ChatState? { findKeyed(workspaces.flatMap(\.chats), key) }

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

    func photos(_ chat: ChatState) -> [OutgoingImage] { photos[chat.stableKey] ?? [] }
    func addPhoto(_ image: OutgoingImage, in chat: ChatState) { photos[chat.stableKey, default: []].append(image) }
    func removePhoto(_ id: UUID, in chat: ChatState) { photos[chat.stableKey]?.removeAll { $0.id == id } }

    /// 쓴 글과 사진을 보낸다. 응답 중이면 대기열에 쌓는다. 연결이 끊겨 있으면 보내지 않고 입력창에 그대로 둔다.
    func sendDraft(in chat: ChatState) {
        let message = Outgoing(text: draft(chat).trimmingCharacters(in: .whitespacesAndNewlines), images: photos(chat))
        guard link == .online, !message.text.isEmpty || !message.images.isEmpty else { return }
        setDraft("", in: chat)
        photos[chat.stableKey] = nil
        if chat.busy { outbox.queue.enqueue(message, key: chat.stableKey) } else { sendNow(message, in: chat) }
    }

    func dequeue(at index: Int, in chat: ChatState) { outbox.queue.remove(at: index, key: chat.stableKey) }

    /// 응답이 실패로 끝나면 대기열은 저절로 이어지지 않는다. 사용자가 눌러 다음 말을 보낸다.
    func sendQueued(in chat: ChatState) {
        guard link == .online, !chat.busy, let next = outbox.queue.next(chat.stableKey) else { return }
        sendNow(next, in: chat)
    }

    private func sendNow(_ message: Outgoing, in chat: ChatState) { transmit(outbox.add(message, to: chat), in: chat) }

    /// 들어가지 못한 메시지를 같은 번호로 다시 보낸다. 사실은 들어갔었다면 맥이 다시 넣지 않고 들어갔다고만 알린다.
    func resend(_ item: OutboxItem) {
        guard link == .online, let chat = chat(of: item), !chat.busy, let again = outbox.resend(item.id) else { return }
        transmit(again, in: chat)
    }

    func discard(_ item: OutboxItem) { outbox.remove(item.id) }

    func chat(of item: OutboxItem) -> ChatState? { workspaces.lazy.flatMap(\.chats).first { $0.stableKey == item.key } }

    /// 끊긴 사이에 보낸 것이 채팅에 들어갔는지 묻는다.
    private func verifySent() {
        let ids = Array(outbox.unconfirmed.prefix(100))
        guard !ids.isEmpty else { return }
        write(["type": "phone.sent", "ids": ids])
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(10))
            if self?.link == .online { self?.outbox.unanswered(ids) }
        }
    }

    private func transmit(_ item: OutboxItem, in chat: ChatState) {
        let message = item.message
        var msg: [String: Any] = ["type": "chat.send", "text": message.text, "workspaceId": chat.workspaceId, "chatId": chat.chatId, "sendId": item.id.uuidString]
        if !message.images.isEmpty { msg["images"] = message.images.map { ["data": $0.data.base64EncodedString(), "mediaType": $0.mediaType] } }
        command(chat, msg)
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(30))
            guard let self, self.outbox.late(item.id), self.link == .online else { return }
            self.verifySent()
            self.sync()
        }
        // 맥의 답이 오기 전에 또 보내 거절되지 않게 응답 중으로 본다. 거절되면 스냅샷이 되돌린다.
        if let wi = workspaces.firstIndex(where: { $0.connId == chat.connId && $0.workspaceId == chat.workspaceId }),
           let ci = workspaces[wi].chats.firstIndex(where: { $0.id == chat.id }) { workspaces[wi].chats[ci].busy = true }
    }

    /// 응답이 끝난 채팅에 큐의 다음 말을 보낸다.
    private func flushQueue(_ connId: String, _ msg: WireEventMsg) {
        guard let wid = msg.workspaceId, let cid = msg.chatId,
              let chat = workspaces.first(where: { $0.connId == connId && $0.workspaceId == wid })?.chats.first(where: { $0.chatId == cid }),
              !outbox.holds(chat), let next = outbox.queue.next(chat.stableKey) else { return }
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

    func permissionModes(for chat: ChatState) -> [String] { agents[chat.connId]?.first { $0.id == chat.harness }?.permissionModes ?? [] }

    /// 맥은 보낸 설정으로 모델·추론 강도를 갈아 끼우므로 지금 것을 같이 보낸다.
    func setPermission(_ mode: String, in chat: ChatState) {
        var settings = chatSettings(model: chat.model, effort: chat.effort, in: models(for: chat))
        settings["permissionMode"] = mode
        command(chat, ["type": "chat.configure", "workspaceId": chat.workspaceId, "chatId": chat.chatId, "settings": settings])
    }

    // MARK: 목표

    func startGoal(_ draft: GoalDraft, in chat: ChatState) {
        var msg = draft.message()
        msg["workspaceId"] = chat.workspaceId
        msg["chatId"] = chat.chatId
        command(chat, msg)
    }

    /// 목표 글을 맥의 AI가 다듬는다. 답은 refined로 온다.
    func refineGoal(id: String, _ text: String, in chat: ChatState) {
        command(chat, ["type": "goal.refine", "workspaceId": chat.workspaceId, "id": id, "text": text])
    }

    /// 끝나지 않은 목표에 일을 덧붙인다. 붙은 것은 goal.update로 온다.
    func addToGoal(_ goal: GoalState, _ text: String) {
        command(connId: goal.connId, ["type": "goal.add", "goalId": goal.id, "text": text])
    }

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
        // 맥을 다시 켜면 연결 id가 바뀐다. 보낼 때마다 지금 것을 찾는다.
        let send = { [weak self] (msg: [String: Any]) in
            guard let self, let now = self.workspaceState(ws.id) else { return }
            self.command(connId: now.connId, msg)
        }
        controller.output = { send(["type": "term.input", "termId": id, "data": $0]) }
        controller.act = { action in
            switch action {
            case .open(let size): send(["type": "term.open", "termId": id, "workspaceId": ws.workspaceId, "cols": size.cols, "rows": size.rows])
            case .resize(let size): send(["type": "term.resize", "termId": id, "cols": size.cols, "rows": size.rows])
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

    // chatId는 worktree에서 도는 채팅일 때만. 어느 폴더인지는 맥이 안다.
    static func changesKey(_ workspaceKey: String, _ chatId: String?) -> String { "\(workspaceKey)|\(chatId ?? "")" }
    static func diffKey(_ workspaceKey: String, _ chatId: String?, _ path: String) -> String { "\(changesKey(workspaceKey, chatId))|\(path)" }

    func askChanges(_ ws: WorkspaceState, _ chatId: String?) { ask("changes.list", ws, chatId, [:]) }
    func askDiff(_ ws: WorkspaceState, _ chatId: String?, _ path: String) { ask("changes.diff", ws, chatId, ["path": path]) }

    private func ask(_ type: String, _ ws: WorkspaceState, _ chatId: String?, _ more: [String: String]) {
        guard changesAllowed, link == .online else { return }
        var msg = more.merging(["type": type, "workspaceId": ws.workspaceId]) { $1 }
        msg["chatId"] = chatId
        command(connId: ws.connId, msg)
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
        if let type = msg["type"] as? String { errors[type] = nil }
        write(["type": "phone.cmd", "connId": connId, "msg": msg])
    }

    private func write(_ object: [String: Any]) {
        guard let socket, let data = try? JSONSerialization.data(withJSONObject: object),
              let text = String(data: data, encoding: .utf8) else { return }
        socket.send(.string(text)) { _ in }
    }
}

/// 여러 곳에서 부를 수 있는 답을 한 번만 넘긴다. 핑의 답은 끊길 때 또 불릴 수 있다.
private final class Once: @unchecked Sendable {
    private let lock = NSLock()
    private var done: ((Bool) -> Void)?
    init(_ done: @escaping (Bool) -> Void) { self.done = done }
    func callAsFunction(_ value: Bool) {
        let run = lock.withLock { defer { done = nil }; return done }
        run?(value)
    }
}
