import Foundation

/// 대화창에 그리는 한 줄. 서버 TranscriptItem(shared/protocol.ts)을 폰에서 쓰는 만큼만 옮긴 것.
enum ChatItem: Identifiable, Equatable {
    case user(id: Int, text: String)
    case assistant(id: Int, text: String)
    case tool(id: Int, toolId: String?, name: String, status: String)
    case error(id: Int, message: String)

    var id: Int {
        switch self {
        case .user(let id, _), .assistant(let id, _), .tool(let id, _, _, _), .error(let id, _): id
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

    init(id: String, tool: String, server: String?, input: WireInput?) {
        self.id = id
        self.tool = tool
        self.server = server
        questions = tool == "AskUserQuestion" ? Self.parse(input) : nil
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

/// 채팅별로 쌓아 두는 보낼 말. 응답 중에 입력한 것을 응답이 끝나면 차례로 보낸다.
struct SendQueue: Equatable {
    private var items: [String: [String]] = [:]

    func list(_ key: String) -> [String] { items[key] ?? [] }
    mutating func enqueue(_ text: String, key: String) { items[key, default: []].append(text) }
    mutating func next(_ key: String) -> String? {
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

    var id: String { ChatState.key(connId, workspaceId, chatId) }
    static func key(_ connId: String, _ workspaceId: String, _ chatId: String) -> String { "\(connId)|\(workspaceId)|\(chatId)" }

    /// 서버 이벤트 한 건을 대화에 반영한다. 이어지는 text 조각은 한 말풍선으로 합친다.
    mutating func apply(_ w: WireItem) {
        switch w.type {
        case "user":
            items.append(.user(id: take(), text: w.text ?? ""))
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
            if let tid = w.id, let i = items.lastIndex(where: { if case .tool(_, tid, _, _) = $0 { true } else { false } }),
               case .tool(let id, _, let name, _) = items[i] {
                items[i] = .tool(id: id, toolId: tid, name: (w.name?.isEmpty == false ? w.name! : name), status: w.status ?? "completed")
            } else {
                items.append(.tool(id: take(), toolId: w.id, name: w.name ?? "", status: w.status ?? "started"))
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
}

/// 도구 입력. 질문(questions)만 읽고, 객체가 아니거나 다른 모양이면 비워 둔다(다른 도구의 input은 제각각).
struct WireInput: Decodable {
    var questions: [WireQuestion]?
    private enum Key: String, CodingKey { case questions }
    init(from decoder: Decoder) throws {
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
    var busy: Bool
    var items: [WireItem]
    var pending: [WirePending]
}

struct WireWorkspace: Decodable {
    var workspaceId: String
    var name: String
    var chats: [WireChat]
}

struct WireConn: Decodable {
    var connId: String
    var workspaces: [WireWorkspace]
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
}

/// 서버 → 폰 메시지(phone.snapshot / phone.event / phone.error).
struct WireServerMsg: Decodable {
    var type: String
    var conns: [WireConn]?
    var connId: String?
    var msg: WireEventMsg?
    var message: String?
    /// phone.snapshot: 이 기기가 터미널을 쓸 수 있는지.
    var terminal: Bool?
}
