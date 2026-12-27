import Foundation

/// 보냈지만 맥의 채팅에 들어갔는지 아직 모르거나, 들어가지 못한 메시지.
struct OutboxItem: Codable, Equatable, Identifiable {
    enum Status: Codable, Equatable {
        case sending
        /// 답을 받기 전에 끊겼다. 다시 붙으면 맥에 물어본다.
        case unconfirmed
        case failed(String)
    }

    /// 맥에 같이 보내는 번호. 다시 보낼 때도 같은 번호라, 이미 들어간 메시지가 두 번 들어가지 않는다.
    let id: UUID
    let workspaceId: String
    let chatId: String
    /// 채팅이 닫힌 뒤에도 어디에 보낸 것인지 보이게 이름을 남긴다.
    let chatName: String
    let message: Outgoing
    var status: Status = .sending

    var key: String { ChatState.stableKey(workspaceId, chatId) }
    var reason: String? { if case .failed(let why) = status { why } else { nil } }
}

/// 폰에서 보낸 메시지를 맥이 채팅에 넣었다고 알릴 때까지 갖고 있다. 실패해도 저절로 다시 보내지 않고 사용자가 고른다.
struct Outbox: Codable, Equatable {
    static let notDelivered = "맥에 들어가지 않았습니다"
    static let unknown = "맥에 들어갔는지 확인하지 못했습니다. 대화에 이미 보이면 지우세요"

    private(set) var items: [OutboxItem] = []
    /// 응답 중에 입력해 둔 말. 응답이 끝나면 차례로 보낸다.
    var queue = SendQueue()

    func list(_ chat: ChatState) -> [OutboxItem] { items.filter { $0.key == chat.stableKey } }
    /// 들어가지 못한 것. 피드에 모아 보인다.
    var failed: [OutboxItem] { items.filter { $0.reason != nil } }
    var unconfirmed: [String] { items.filter { $0.status == .unconfirmed }.map(\.id.uuidString) }
    func item(_ id: UUID) -> OutboxItem? { items.first { $0.id == id } }

    mutating func add(_ message: Outgoing, to chat: ChatState, id: UUID = UUID()) -> OutboxItem {
        let item = OutboxItem(id: id, workspaceId: chat.workspaceId, chatId: chat.chatId, chatName: chat.name, message: message)
        items.append(item)
        return item
    }

    mutating func resend(_ id: UUID) -> OutboxItem? {
        guard let i = items.firstIndex(where: { $0.id == id }), items[i].status != .sending else { return nil }
        items[i].status = .sending
        return items[i]
    }

    mutating func remove(_ id: UUID) { items.removeAll { $0.id == id } }

    /// 폰에서 보낸 글이 채팅에 들어갔다. 번호를 돌려주지 않는 예전 맥이면 같은 채팅의 같은 글로 알아본다.
    mutating func entered(sendId: String?, fromPhone: Bool, workspaceId: String?, chatId: String?, text: String?) {
        if let sendId {
            items.removeAll { $0.id.uuidString == sendId.uppercased() }
        } else if fromPhone, let i = items.firstIndex(where: { $0.workspaceId == workspaceId && $0.chatId == chatId && $0.message.text == text && $0.status == .sending }) {
            items.remove(at: i)
        }
    }

    /// 맥의 답: asked 가운데 entered만 들어갔다. 그 사이 다시 보내는 중인 것은 새 답을 기다린다.
    mutating func checked(asked: [String], entered: [String]) {
        let asked = Set(asked.map { $0.uppercased() }), entered = Set(entered.map { $0.uppercased() })
        items.removeAll { entered.contains($0.id.uuidString) }
        for i in items.indices where items[i].status == .unconfirmed && asked.contains(items[i].id.uuidString) { items[i].status = .failed(Self.notDelivered) }
    }

    mutating func fail(_ id: String, _ reason: String) {
        guard let i = items.firstIndex(where: { $0.id.uuidString == id.uppercased() }) else { return }
        items[i].status = .failed(reason)
    }

    /// 연결이 끊겼거나 앱을 다시 켰다. 보내던 것은 들어갔는지 모른다.
    mutating func lost() {
        for i in items.indices where items[i].status == .sending { items[i].status = .unconfirmed }
    }

    /// 오래 답이 없다.
    mutating func late(_ id: UUID) -> Bool {
        guard let i = items.firstIndex(where: { $0.id == id }), items[i].status == .sending else { return false }
        items[i].status = .unconfirmed
        return true
    }

    /// 물어도 답하지 않는다(번호를 모르는 예전 맥).
    mutating func unanswered(_ ids: [String]) {
        for i in items.indices where items[i].status == .unconfirmed && ids.contains(items[i].id.uuidString) { items[i].status = .failed(Self.unknown) }
    }

    /// 앞의 말이 아직 들어가지 않았으면 대기열의 다음 말을 먼저 보내지 않는다.
    func holds(_ chat: ChatState) -> Bool { !list(chat).isEmpty }
}

/// 전송함을 앱을 껐다 켜도 남게 파일로 둔다. 사진이 들어 있어 UserDefaults에 넣지 않고, 백업에도 넣지 않는다.
struct OutboxFile {
    let url: URL

    func load() -> Outbox {
        guard let data = try? Data(contentsOf: url), var saved = try? JSONDecoder().decode(Outbox.self, from: data) else { return Outbox() }
        saved.lost()
        return saved
    }

    func save(_ outbox: Outbox) throws {
        guard outbox != Outbox() else {
            if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
            return
        }
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        #if os(iOS)
        try JSONEncoder().encode(outbox).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try JSONEncoder().encode(outbox).write(to: url, options: .atomic)
        #endif
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var file = url
        try file.setResourceValues(values)
    }
}
