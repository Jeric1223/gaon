import Foundation

/// 대화창에 그리는 한 줄. 서버 TranscriptItem(shared/protocol.ts)을 폰에서 쓰는 만큼만 옮긴 것.
enum ChatItem: Identifiable, Equatable {
    /// images: 같이 보낸 사진 수.
    case user(id: Int, text: String, images: Int = 0)
    case assistant(id: Int, text: String)
    /// summary: 입력에서 뽑은 한 줄(실행한 명령, 고친 파일).
    case tool(id: Int, toolId: String?, name: String, status: String, summary: String = "")
    case error(id: Int, message: String)

    var id: Int {
        switch self {
        case .user(let id, _, _), .assistant(let id, _), .tool(let id, _, _, _, _), .error(let id, _): id
        }
    }
}

struct QuestionOption: Equatable {
    let label: String
    let description: String?
}

/// 에이전트의 질문(AskUserQuestion) 한 개. 맥 웹의 Question(web/src/tools.ts)과 같은 모양.
struct Question: Equatable {
    let question: String
    let header: String?
    let multiSelect: Bool
    let options: [QuestionOption]
}

/// 한 질문의 답: 고른 라벨들과 직접 입력을 ", "로 잇는다(웹 joinAnswer와 같은 형식).
func joinAnswer(_ picked: [String], typed: String) -> String {
    let t = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    return (t.isEmpty ? picked : picked + [t]).joined(separator: ", ")
}

struct PendingPermission: Identifiable, Equatable {
    let id: String
    let tool: String
    let server: String?
    /// AskUserQuestion이고 모양이 맞을 때만. 아니면 nil(허용/거부 카드로 보여 준다).
    let questions: [Question]?
    /// 무엇을 허용하는지 보여 줄 글(실행할 명령, 고칠 파일 등). 맥이 입력을 주지 않았으면 nil.
    let detail: String?

    init(id: String, tool: String, server: String?, input: WireInput?) {
        self.id = id
        self.tool = tool
        self.server = server
        questions = tool == "AskUserQuestion" ? Self.parse(input) : nil
        detail = input?.value.flatMap { describeInput($0) }
    }

    init(_ w: WirePending) { self.init(id: w.id, tool: w.tool, server: w.server, input: w.input) }

    private static func parse(_ input: WireInput?) -> [Question]? {
        guard let qs = input?.questions, !qs.isEmpty else { return nil }
        var out: [Question] = []
        for q in qs {
            guard let text = q.question, let opts = q.options, opts.allSatisfy({ $0.label != nil }) else { return nil }
            out.append(Question(question: text, header: q.header, multiSelect: q.multiSelect ?? false,
                                options: opts.map { QuestionOption(label: $0.label!, description: $0.description) }))
        }
        return out
    }
}

/// 보낼 사진. 서버로는 base64로 간다.
struct OutgoingImage: Codable, Equatable, Identifiable {
    let id: UUID
    let data: Data
    let mediaType: String
}

/// 보낼 말 한 번.
struct Outgoing: Codable, Equatable, ExpressibleByStringLiteral {
    var text: String
    var images: [OutgoingImage] = []
    init(text: String, images: [OutgoingImage] = []) { self.text = text; self.images = images }
    init(stringLiteral value: String) { text = value }
}

/// 채팅별(stableKey)로 쌓아 두는 보낼 말. 응답 중에 입력한 것을 응답이 끝나면 차례로 보낸다.
struct SendQueue: Codable, Equatable {
    private var items: [String: [Outgoing]] = [:]

    func list(_ key: String) -> [Outgoing] { items[key] ?? [] }
    mutating func enqueue(_ message: Outgoing, key: String) { items[key, default: []].append(message) }
    mutating func next(_ key: String) -> Outgoing? {
        guard var xs = items[key], !xs.isEmpty else { return nil }
        let first = xs.removeFirst()
        items[key] = xs.isEmpty ? nil : xs
        return first
    }
    mutating func remove(at index: Int, key: String) {
        guard var xs = items[key], xs.indices.contains(index) else { return }
        xs.remove(at: index)
        items[key] = xs.isEmpty ? nil : xs
    }
    mutating func clear() { items = [:] }
}

struct ChatState: Identifiable, Equatable {
    let connId: String
    let workspaceId: String
    let chatId: String
    var busy = false
    var items: [ChatItem] = []
    var pending: [PendingPermission] = []
    var nextId = 0
    /// 맥에서 붙인 이름이나 첫 메시지. 모르면 폰이 가진 첫 메시지로 정한다.
    var title: String?
    /// 마지막으로 글이 오간 시각(맥의 시계, epoch ms). 지난 대화를 이어 연 것처럼 모르면 nil.
    var updatedAt: Double?
    /// 에이전트와 고른 모델·추론 강도. 맥이 알려 주지 않았거나 고르지 않았으면 nil.
    var harness: String?
    var model: String?
    var effort: String?
    var permissionMode: String?
    /// 워크스페이스 폴더가 아닌 worktree에서 돈다. 바뀐 파일을 그 채팅의 것으로 본다.
    var worktree = false

    var id: String { ChatState.key(connId, workspaceId, chatId) }
    /// 맥을 다시 켜면 바뀌는 연결 id를 뺀 키. 폰에 남겨 두는 것은 이 키로 찾는다.
    var stableKey: String { Self.stableKey(workspaceId, chatId) }
    static func stableKey(_ workspaceId: String, _ chatId: String) -> String { "\(workspaceId)|\(chatId)" }
    static func key(_ connId: String, _ workspaceId: String, _ chatId: String) -> String { "\(connId)|\(workspaceId)|\(chatId)" }

    /// 서버 이벤트 한 건을 대화에 반영한다. 이어지는 text 조각은 한 말풍선으로 합친다.
    mutating func apply(_ w: WireItem) {
        switch w.type {
        case "user":
            items.append(.user(id: take(), text: w.text ?? "", images: w.imageCount ?? 0))
            busy = true
        case "text":
            if case .assistant(let id, let old)? = items.last {
                items[items.count - 1] = .assistant(id: id, text: old + (w.text ?? ""))
            } else {
                items.append(.assistant(id: take(), text: w.text ?? ""))
            }
            busy = true
        case "tool":
            // 같은 id의 started → completed/failed는 한 줄로 합친다. 완료 이벤트의 name은 비어 있을 수 있다.
            if let tid = w.id, let i = items.lastIndex(where: { if case .tool(_, tid, _, _, _) = $0 { true } else { false } }),
               case .tool(let id, _, let name, _, let summary) = items[i] {
                items[i] = .tool(id: id, toolId: tid, name: (w.name?.isEmpty == false ? w.name! : name), status: w.status ?? "completed", summary: w.input == nil ? summary : toolSummary(name, w.input))
            } else {
                items.append(.tool(id: take(), toolId: w.id, name: w.name ?? "", status: w.status ?? "started", summary: toolSummary(w.name ?? "", w.input)))
            }
            busy = true
        case "error":
            items.append(.error(id: take(), message: w.message ?? "오류"))
            busy = false
        case "done":
            busy = false
        default:
            break // context 등 폰에서 그리지 않는 이벤트
        }
    }

    private mutating func take() -> Int {
        defer { nextId += 1 }
        return nextId
    }
}

struct WorkspaceState: Identifiable, Equatable {
    let connId: String
    let workspaceId: String
    var name: String
    /// 폴더 없는 일반 채팅(Claude만 쓴다).
    var plain = false
    var chats: [ChatState]
    var id: String { "\(connId)|\(workspaceId)" }
}

// MARK: - 와이어

/// TranscriptItem / ChatEvent. 종류마다 필드가 달라 선택값만 가진 한 구조로 읽는다.
struct WireItem: Decodable {
    var type: String
    var text: String?
    var id: String?
    var name: String?
    var status: String?
    var message: String?
    var input: JSONValue?
    var imageCount: Int?
}

/// 도구 입력. 질문(questions)은 따로 읽고, 나머지는 도구마다 제각각이라 있는 그대로(value) 둔다.
struct WireInput: Decodable {
    var questions: [WireQuestion]?
    var value: JSONValue?
    private enum Key: String, CodingKey { case questions }
    init(from decoder: Decoder) throws {
        value = try? JSONValue(from: decoder)
        let c = try? decoder.container(keyedBy: Key.self)
        questions = try? c?.decode([WireQuestion].self, forKey: .questions)
    }
}

struct WireQuestion: Decodable {
    var question: String?
    var header: String?
    var multiSelect: Bool?
    var options: [WireOption]?
}

struct WireOption: Decodable {
    var label: String?
    var description: String?
}

struct WirePending: Decodable {
    var id: String
    var tool: String
    var server: String?
    var input: WireInput?
}

struct WireChat: Decodable {
    var chatId: String
    var title: String?
    var updatedAt: Double?
    var harness: String?
    var model: String?
    var effort: String?
    var permissionMode: String?
    var worktree: Bool?
    var busy: Bool
    var items: [WireItem]
    var pending: [WirePending]
}

struct WireWorkspace: Decodable {
    var workspaceId: String
    var name: String
    var plain: Bool?
    var chats: [WireChat]
}

struct WireConn: Decodable {
    var connId: String
    var workspaces: [WireWorkspace]
    var agents: [AgentChoice]?
    var goals: [WireGoal]?
}

struct WireSettings: Decodable {
    var model: String?
    var effort: String?
    var permissionMode: String?
}

/// phone.event의 msg. 종류별로 쓰는 필드만 선택값으로 둔다.
struct WireEventMsg: Decodable {
    var type: String
    var workspaceId: String?
    var chatId: String?
    var event: WireItem?
    var text: String?
    var items: [WireItem]?
    var id: String?
    var tool: String?
    var server: String?
    var input: WireInput?
    // term.data / term.exit
    var termId: String?
    var data: String?
    var replay: Bool?
    // chat.user: 폰에서 보낸 사진 수
    var imageCount: Int?
    // chat.user: 폰이 붙인 번호와, 폰에서 온 글인지
    var sendId: String?
    var from: String?
    // chat.tool
    var name: String?
    var output: String?
    var hidden: Bool?
    // chat.settings / chat.options
    var harness: String?
    var settings: WireSettings?
    var models: [ModelChoice]?
    var permissionModes: [String]?
    // commands
    var list: [SlashCommand]?
    // goal.update / goal.list
    var goal: WireGoal?
    var goals: [WireGoal]?
    // chat.title
    var title: String?
    // changes / changes.diff
    var repo: Bool?
    var branch: String?
    var files: [ChangedFile]?
    var truncated: Bool?
    var path: String?
    var diff: FileDiff?
    var error: String?
    // usage
    var claude: UsageLimits?
}

/// 서버 → 폰 메시지(phone.snapshot / phone.event / phone.error).
struct WireServerMsg: Decodable {
    var type: String
    var conns: [WireConn]?
    var connId: String?
    var msg: WireEventMsg?
    var message: String?
    /// phone.error: 실패한 명령과, 채팅에 들어가지 못한 메시지의 번호.
    var cmd: String?
    var sendId: String?
    /// phone.sent: 물어본 번호와 그 가운데 채팅에 들어간 것.
    var asked: [String]?
    var ids: [String]?
    /// phone.event: 맥이 보낸 시각(epoch ms).
    var at: Double?
    /// phone.snapshot: 이 기기가 터미널을 쓸 수 있는지.
    var terminal: Bool?
    /// phone.snapshot: 이 기기가 바뀐 파일을 볼 수 있는지.
    var changes: Bool?
    /// phone.snapshot: 이 기기가 권한 모드를 바꾸고 목표를 시작할 수 있는지.
    var control: Bool?
}

/// 요금제 사용량(%). 맥이 모르는 창은 비어 있다. shared/protocol.ts의 UsageLimits와 같은 모양.
struct UsageLimits: Decodable, Equatable {
    struct Scoped: Decodable, Equatable { var label: String; var percent: Double }
    struct Resets: Decodable, Equatable { var fiveHour: Double?; var weekly: Double?; var scoped: Double? }
    var fiveHour: Double?
    var weekly: Double?
    var scoped: Scoped?
    var resets: Resets?
    /// 맥이 답했지만 아는 값이 하나도 없다. 초기화 시각만으로는 보일 것이 없다.
    var isEmpty: Bool { fiveHour == nil && weekly == nil && scoped == nil }
}

/// 모양을 모르는 JSON.
indirect enum JSONValue: Decodable, Equatable {
    case null, bool(Bool), number(Double), string(String), array([JSONValue]), object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([JSONValue].self) { self = .array(v) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    var text: String {
        switch self {
        case .null: "null"
        case .bool(let v): v ? "true" : "false"
        case .number(let v): v == v.rounded() && abs(v) < 1e15 ? String(Int64(v)) : String(v)
        case .string(let v): v
        case .array(let v): "[" + v.map(\.text).joined(separator: ", ") + "]"
        case .object(let v): "{" + v.sorted { $0.key < $1.key }.map { "\($0.key): \($0.value.text)" }.joined(separator: ", ") + "}"
        }
    }
}

/// 권한 카드에 보일 도구 입력. 명령·파일 경로를 맨 앞에 두고 나머지 항목도 빠뜨리지 않는다. 긴 값은 자르되 잘랐다고 적는다.
func describeInput(_ value: JSONValue, limit: Int = 2000) -> String? {
    func cut(_ s: String) -> String { s.count > limit ? "\(s.prefix(limit))\n… (\(s.count - limit)자 더 있음)" : s }
    guard case .object(let o) = value else {
        let t = value.text
        return value == .null || t.isEmpty ? nil : cut(t)
    }
    let first = ["command", "file_path", "path", "url"]
    let keys = first.filter { o[$0] != nil } + o.keys.filter { !first.contains($0) }.sorted()
    let lines = keys.map { key in key == keys.first && first.contains(key) ? cut(o[key]!.text) : "\(key): \(cut(o[key]!.text))" }
    return lines.isEmpty ? nil : lines.joined(separator: "\n")
}

/// 키로 찾는다. 맥의 가온을 다시 켜면 맨 앞의 연결 id가 바뀌므로, 없으면 그 뒤가 같은 것을 찾아 열어 둔 화면을 이어 간다.
func findKeyed<T: Identifiable>(_ list: [T], _ key: String) -> T? where T.ID == String {
    if let hit = list.first(where: { $0.id == key }) { return hit }
    guard let bar = key.firstIndex(of: "|") else { return nil }
    let rest = key[bar...]
    return list.first { item in item.id.firstIndex(of: "|").map { item.id[$0...] == rest } ?? false }
}

/// 맥이 다시 켜졌지만 가온 창이 아직 지난 채팅을 다 열지 않았다. 서버가 창보다 먼저 뜨므로 그 사이의 스냅샷은 비어 있거나 덜 차 있다.
/// 전에 보던 창이 그대로 있으면 없어진 채팅은 맥에서 정말 닫은 것이다.
func windowComing(_ old: [WorkspaceState], _ conns: [WireConn]) -> Bool {
    guard !conns.contains(where: { c in old.contains { $0.connId == c.connId } }) else { return false }
    let now = Dictionary(conns.flatMap(\.workspaces).map { ($0.workspaceId, $0.chats) }, uniquingKeysWith: +)
    return old.contains { w in
        guard let chats = now[w.workspaceId] else { return true }
        return w.chats.contains { was in
            guard let chat = chats.first(where: { $0.chatId == was.chatId }) else { return true }
            return chat.items.isEmpty && !was.items.isEmpty
        }
    }
}
