import Foundation

/// 채팅과 그것이 속한 워크스페이스.
struct FeedChat: Identifiable, Equatable {
    let workspace: String
    let chat: ChatState
    var id: String { chat.id }
}

struct FeedAsk: Identifiable, Equatable {
    let workspace: String
    let chat: ChatState
    let permission: PendingPermission
    var id: String { permission.id }
}

/// 피드에 보일 것: 답을 기다리는 요청, 진행 중인 채팅, 최근에 끝난 채팅. 한 채팅은 한 곳에만 나온다.
struct Feed: Equatable {
    var asks: [FeedAsk] = []
    var working: [FeedChat] = []
    var recent: [FeedChat] = []

    init(_ workspaces: [WorkspaceState], recentLimit: Int = 10) {
        for w in workspaces {
            for c in w.chats {
                if !c.pending.isEmpty { asks += c.pending.map { FeedAsk(workspace: w.name, chat: c, permission: $0) } }
                else if c.busy { working.append(FeedChat(workspace: w.name, chat: c)) }
                else if c.updatedAt != nil { recent.append(FeedChat(workspace: w.name, chat: c)) }
            }
        }
        recent = Array(recent.sorted { $0.chat.updatedAt! > $1.chat.updatedAt! }.prefix(recentLimit))
    }

    var isEmpty: Bool { asks.isEmpty && working.isEmpty && recent.isEmpty }
}

extension ChatState {
    /// 목록에 보일 이름. 맥에서 준 이름이 없으면 맥 화면과 같은 규칙(첫 메시지의 첫 줄, 40자)으로 정한다.
    var name: String {
        if let title, !title.isEmpty { return title }
        for case .user(_, let text) in items {
            guard let line = text.split(whereSeparator: \.isNewline).map({ $0.trimmingCharacters(in: .whitespaces) }).first(where: { !$0.isEmpty }) else { continue }
            return line.count > 40 ? "\(line.prefix(40))…" : line
        }
        return "새 채팅"
    }

    /// 마지막 메시지의 한 줄 미리보기.
    var preview: String? {
        for item in items.reversed() {
            switch item {
            case .assistant(_, let t), .user(_, let t):
                let flat = t.split(whereSeparator: \.isWhitespace).joined(separator: " ")
                if !flat.isEmpty { return String(flat.prefix(200)) }
            case .error(_, let m): return m
            case .tool: continue
            }
        }
        return nil
    }
}

/// 이름·대화 내용·워크스페이스 이름으로 찾는다. 맞는 채팅이 없는 워크스페이스는 뺀다.
func search(_ workspaces: [WorkspaceState], _ query: String) -> [WorkspaceState] {
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !q.isEmpty else { return workspaces }
    func has(_ s: String) -> Bool { s.range(of: q, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
    return workspaces.compactMap { w in
        if has(w.name) { return w }
        var hit = w
        hit.chats = w.chats.filter { c in
            has(c.name) || c.items.contains { item in
                switch item {
                case .assistant(_, let t), .user(_, let t): has(t)
                default: false
                }
            }
        }
        return hit.chats.isEmpty ? nil : hit
    }
}

/// 채팅마다 마지막으로 본 시각(맥의 시계). 맥을 다시 켜면 연결 id가 바뀌므로 폴더와 채팅 id로 기억한다.
struct ReadMarks: Codable, Equatable {
    private var seen: [String: Double] = [:]
    private var started = false

    private static func key(_ c: ChatState) -> String { "\(c.workspaceId)|\(c.chatId)" }

    /// 처음 연결했을 때 이미 있던 대화는 읽은 것으로 친다. 기준을 잡았으면 true.
    mutating func begin(_ chats: [ChatState]) -> Bool {
        guard !started else { return false }
        started = true
        for c in chats { _ = see(c) }
        return true
    }

    func isUnread(_ c: ChatState) -> Bool {
        guard started, !c.busy, let at = c.updatedAt else { return false }
        return at > (seen[Self.key(c)] ?? 0)
    }

    /// 지금까지의 대화를 봤다. 달라진 게 있으면 true.
    mutating func see(_ c: ChatState) -> Bool {
        guard let at = c.updatedAt, at > (seen[Self.key(c)] ?? 0) else { return false }
        seen[Self.key(c)] = at
        return true
    }
}

/// 지난 시간을 짧게("방금", "5분", "3시간", "2일").
func ago(_ at: Double, now: Double) -> String {
    let s = Int((now - at) / 1000)
    if s < 60 { return "방금" }
    if s < 3600 { return "\(s / 60)분" }
    if s < 86400 { return "\(s / 3600)시간" }
    return "\(s / 86400)일"
}
