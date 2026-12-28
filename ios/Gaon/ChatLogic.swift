import Foundation

// MARK: 도구

struct ToolCall: Identifiable, Equatable {
    let id: Int
    let toolId: String?
    let name: String
    let status: String
    let summary: String

    var running: Bool { status == "started" }
    var failed: Bool { status == "failed" }
    /// mcp__서버__도구에서 도구 이름만.
    var label: String {
        guard name.hasPrefix("mcp__") else { return name.isEmpty ? "도구" : name }
        let parts = name.components(separatedBy: "__")
        return parts.count > 2 ? parts.dropFirst(2).joined(separator: "__") : name
    }
}

/// 대화에 그릴 한 줄. 이어진 도구 호출은 하나로 묶는다.
enum ChatLine: Identifiable, Equatable {
    case item(ChatItem)
    case tools([ToolCall])

    var id: Int {
        switch self {
        case .item(let i): i.id
        case .tools(let t): t[0].id
        }
    }
}

func chatLines(_ items: [ChatItem]) -> [ChatLine] {
    var out: [ChatLine] = []
    for item in items {
        guard case .tool(let id, let toolId, let name, let status, let summary) = item else { out.append(.item(item)); continue }
        let call = ToolCall(id: id, toolId: toolId, name: name, status: status, summary: summary)
        if case .tools(let before)? = out.last { out[out.count - 1] = .tools(before + [call]) } else { out.append(.tools([call])) }
    }
    return out
}

/// 앞에서 몇 줄을 보일 때만 그릴지. LazyVStack은 안 보이는 줄의 높이를 어림잡아, 글자가 크면 끝으로 내렸을 때 빈 자리가 보인다.
/// 끝의 20~39줄은 늘 그려 높이를 정확히 안다. 답이 올 때마다 줄이 옮겨 가지 않게 20줄씩 넘긴다.
func lazySplit(_ count: Int) -> Int { max(0, count / 20 - 1) * 20 }

/// 도구 줄에 붙일 한 줄 요약. 맥 화면(web/src/tools.ts의 toolSummary)과 같은 규칙.
func toolSummary(_ name: String, _ input: JSONValue?) -> String {
    guard case .object(let o)? = input else { return "" }
    func s(_ k: String) -> String? { if case .string(let v)? = o[k], !v.isEmpty { v } else { nil } }
    func line(_ t: String) -> String {
        let all = t.split(separator: "\n", omittingEmptySubsequences: true)
        return all.count > 1 ? "\(all[0]) …" : String(all.first ?? "")
    }
    func file(_ p: String) -> String { p.split(separator: "/").last.map(String.init) ?? p }
    if let c = s("command") { return line(c) }
    if name == "Task" || name == "Agent" { return [s("subagent_type"), s("description")].compactMap { $0 }.joined(separator: ": ") }
    if name == "TodoWrite", case .array(let todos)? = o["todos"] {
        let done = todos.filter { if case .object(let t) = $0 { t["status"] == .string("completed") } else { false } }.count
        return "\(done)/\(todos.count) 완료"
    }
    if let p = s("file_path") ?? s("notebook_path") { return file(p) }
    if case .array(let changes)? = o["changes"] {
        let names = changes.compactMap { c -> String? in if case .object(let x) = c, case .string(let p)? = x["path"] { file(p) } else { nil } }
        return names.joined(separator: ", ")
    }
    return line(s("pattern") ?? s("url") ?? s("query") ?? s("path") ?? "")
}

/// 도구 줄을 눌렀을 때 맥에서 받은 입력과 결과.
struct ToolDetail: Equatable {
    var input: String?
    var output: String?
    /// 팩 데이터라 맥에서만 볼 수 있다.
    var hidden = false
    /// 기록에서 밀려나 맥도 모른다.
    var missing = false
}

// MARK: 입력창

struct SlashCommand: Decodable, Equatable, Identifiable {
    let name: String
    let kind: String
    let description: String?
    var id: String { name }
}

/// 입력이 "/이름"뿐이면 찾을 이름, 아니면 nil(맥 화면의 slashQuery와 같다).
func slashQuery(_ text: String) -> String? {
    guard text.range(of: #"^/[\p{L}\p{N}_:.-]*$"#, options: .regularExpression) != nil else { return nil }
    return text.dropFirst().lowercased()
}

/// 앞부분이 맞는 이름 다음에 중간이 맞는 이름. 맥 화면이 직접 처리하는 명령(gaon)은 폰에서 쓸 수 없어 뺀다.
func filterCommands(_ list: [SlashCommand], _ query: String) -> [SlashCommand] {
    let usable = list.filter { $0.kind != "gaon" }
    let q = query.lowercased()
    let head = usable.filter { $0.name.lowercased().hasPrefix(q) }
    return head + usable.filter { !$0.name.lowercased().hasPrefix(q) && $0.name.lowercased().contains(q) }
}

/// / 목록. goal은 맥 화면처럼 맨 위에 둔다(보내면 목표 시작 화면이 열린다).
func commandMenu(_ list: [SlashCommand], _ query: String, goal: Bool) -> [SlashCommand] {
    let item = SlashCommand(name: "goal", kind: "phone", description: "목표를 주면 끝날 때까지 지시")
    return filterCommands((goal ? [item] : []) + list.filter { $0.name != "goal" }, query)
}

/// 채팅별로 쓰다 만 글. 앱을 껐다 켜도 남고, 맥을 다시 켜면 바뀌는 연결 id는 쓰지 않는다.
struct Drafts: Codable, Equatable {
    private var texts: [String: String] = [:]

    subscript(_ c: ChatState) -> String {
        get { texts[c.stableKey] ?? "" }
        set { texts[c.stableKey] = newValue.isEmpty ? nil : newValue }
    }
}

/// 받아쓴 글을 이미 쓴 글 뒤에 붙인다.
func appendDictation(_ base: String, _ spoken: String) -> String {
    guard !spoken.isEmpty else { return base }
    return base.isEmpty || base.last!.isWhitespace ? base + spoken : "\(base) \(spoken)"
}

// MARK: 새 채팅

struct ModelChoice: Decodable, Equatable, Identifiable {
    let id: String
    let label: String
    let efforts: [String]
}

struct AgentChoice: Decodable, Equatable, Identifiable {
    let id: String
    let label: String
    let installed: Bool
    var models: [ModelChoice]
    /// 고를 수 있는 권한 모드. 맥이 주지 않으면 고를 수 없다.
    var permissionModes: [String]?
}

/// 그 워크스페이스에서 고를 수 있는 에이전트. 일반 채팅은 Claude만 된다. 맥이 목록을 주지 않으면(예전 버전) Claude로 연다.
func agentChoices(_ agents: [AgentChoice], plain: Bool) -> [AgentChoice] {
    let all = agents.isEmpty ? [AgentChoice(id: "claude", label: "Claude", installed: true, models: [])] : agents
    return plain ? all.filter { $0.id == "claude" } : all
}

/// 모델과 추론 강도를 맥에 보낼 모양으로. 그 모델이 모르는 강도는 뺀다.
func chatSettings(model: String?, effort: String?, in models: [ModelChoice]) -> [String: String] {
    guard let m = models.first(where: { $0.id == model }) else { return [:] }
    var out = ["model": m.id]
    if let effort, m.efforts.contains(effort) { out["effort"] = effort }
    return out
}

// MARK: 권한 모드

/// 화면에 보일 이름(맥의 PERMISSION_LABEL과 같은 뜻). 모르는 모드는 그대로 보인다.
func permissionLabel(_ mode: String) -> String {
    ["default": "기본(매번 승인)", "acceptEdits": "파일 수정 자동 승인", "plan": "계획만", "bypassPermissions": "전체 허용"][mode] ?? mode
}

// MARK: 목표

/// "/goal 할 일"이면 할 일("/goal"뿐이면 ""), 아니면 nil(맥 화면의 goalQuery와 같다).
func goalQuery(_ text: String) -> String? {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard t.range(of: #"^/goal(\s|$)"#, options: [.regularExpression, .caseInsensitive]) != nil else { return nil }
    return String(t.dropFirst("/goal".count)).trimmingCharacters(in: .whitespacesAndNewlines)
}

/// 목표를 시작할 때 고르는 것. 서버 GoalStart(shared/protocol.ts)와 같은 뜻.
struct GoalDraft: Equatable {
    var text = ""
    /// 권한까지 비서에게 맡긴다.
    var auto = false
    var maxSteps = 30
    var model = "sonnet"
    var maxUsd = ""
    var verify = ""
    /// nil이면 바로 시작한다.
    var startAt: Date?
    var daily = false

    /// 맥에 보낼 수 없는 까닭. 보낼 수 있으면 nil.
    var problem: String? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return "목표를 적어 주세요" }
        if t.range(of: #"^#\d+$"#, options: .regularExpression) != nil { return "이슈로 시작하는 목표는 맥에서만 됩니다" }
        if t.utf16.count > 10_000 { return "목표가 너무 깁니다" }
        if !maxUsd.isEmpty, !(Double(maxUsd).map { $0 > 0 && $0 <= 10_000 } ?? false) { return "비용 상한은 0보다 큰 숫자로 적어 주세요" }
        return nil
    }

    /// goal.start에 실을 칸(workspaceId·chatId는 부르는 쪽이 더한다).
    func message(now: Date = .now) -> [String: Any] {
        var out: [String: Any] = ["type": "goal.start", "text": text.trimmingCharacters(in: .whitespacesAndNewlines), "autonomy": auto ? "auto" : "ask-user", "maxSteps": maxSteps, "model": model]
        if let usd = Double(maxUsd) { out["maxUsd"] = usd }
        let check = verify.trimmingCharacters(in: .whitespacesAndNewlines)
        if !check.isEmpty { out["verify"] = check }
        if let startAt {
            out["startAt"] = Int(nextTime(startAt, after: now).timeIntervalSince1970 * 1000)
            if daily { out["repeat"] = "daily" }
        }
        return out
    }
}

struct RefineAnswer: Equatable {
    var id: String
    var text: String?
    var error: String?
}

/// 고른 시:분의 다음 시각. 지난 시각이면 내일이다(맥 화면의 nextTime과 같다).
func nextTime(_ time: Date, after now: Date, calendar: Calendar = .current) -> Date {
    let hm = calendar.dateComponents([.hour, .minute], from: time)
    return calendar.nextDate(after: now, matching: hm, matchingPolicy: .nextTime) ?? now
}

struct WireGoal: Decodable, Equatable {
    struct Log: Decodable, Equatable { var at: Double?; var step: Int; var action: String; var note: String }
    var id: String
    var workspaceId: String
    var chatId: String
    var text: String
    var status: String
    var step: Int?
    var maxSteps: Int?
    var costUsd: Double?
    var costUnknown: Bool?
    var maxUsd: Double?
    var pauseReason: String?
    var question: String?
    var startAt: Double?
    var createdAt: Double?
    var updatedAt: Double?
    var log: [Log]?
    var added: [String]?
    var verify: String?
}

/// 타임라인 한 줄. 맥 카드(GoalBar.tsx)와 같은 말을 쓴다.
struct GoalStep: Identifiable, Equatable {
    let id: Int
    var label: String
    var icon: String
    var failed: Bool
    var at: Date?
    var note: String

    init(id: Int, _ log: WireGoal.Log) {
        let (label, icon): (String, String) = switch log.action {
        case "instruct": ("지시", "paperplane")
        case "done": ("완료 판단", "checkmark.circle")
        case "ask_user": ("질문", "questionmark.circle")
        case "answer": ("대신 답함", "arrowshape.turn.up.left")
        case "permit": ("권한 판단", "checkmark.shield")
        case "verify": ("완료 검사", "checkmark.circle")
        case "add": ("목표 추가", "plus")
        default: (log.action, "paperplane")
        }
        failed = log.action == "verify" && log.note.hasSuffix(": 실패")
        self.id = id
        self.label = label
        self.icon = failed ? "xmark.circle" : icon
        at = log.at.map { Date(timeIntervalSince1970: $0 / 1000) }
        note = log.note
    }
}

struct GoalState: Identifiable, Equatable {
    let connId: String
    var goal: WireGoal
    var id: String { goal.id }

    var finished: Bool { ["done", "stopped", "failed"].contains(goal.status) }
    /// 비서가 묻는 질문. 권한 요청을 기다리는 것은 권한 카드가 따로 있다.
    var question: String? { goal.status == "waiting-user" ? goal.question : nil }
    var statusText: String {
        switch goal.status {
        case "scheduled": "예약됨"
        case "running": "작업 중"
        case "deciding": "판단 중"
        case "waiting-user": "답 대기"
        case "paused": "일시정지"
        case "done": "완료"
        case "stopped": "중단됨"
        case "failed": "실패"
        default: goal.status
        }
    }
    var progress: String {
        var out: [String] = []
        if let s = goal.step, let m = goal.maxSteps { out.append("지시 \(s)/\(m)") }
        if let c = goal.costUsd {
            var t = String(format: "$%.2f", c)
            if let m = goal.maxUsd { t += " / $\(m == m.rounded() ? String(Int(m)) : String(m))" }
            if goal.costUnknown == true { t += " + 알 수 없음" }
            out.append(t)
        }
        return out.joined(separator: " · ")
    }
}

extension GoalState {
    /// 접어 둔 상태에서도 보이는 "지금 무슨 일인지" 한 줄.
    var nowLine: String? {
        func last(_ action: String) -> String? { goal.log?.last { $0.action == action }?.note }
        return switch goal.status {
        case "deciding": "비서가 다음 할 일을 정하고 있습니다"
        case "running": last("instruct") ?? "작업 채팅이 일하고 있습니다"
        case "paused", "failed": goal.pauseReason
        case "done": last("done")
        default: nil
        }
    }
    /// 최근 것부터.
    var timeline: [GoalStep] { (goal.log ?? []).enumerated().map { GoalStep(id: $0.offset, $0.element) }.reversed() }
}

/// 같은 워크스페이스의 목표를 새것부터. 비용 합계는 아는 금액만 더한다.
func goalHistory(_ goals: [GoalState], of current: GoalState) -> (list: [GoalState], summary: String) {
    let list = goals.filter { $0.connId == current.connId && $0.goal.workspaceId == current.goal.workspaceId }
        .sorted { ($0.goal.createdAt ?? 0) > ($1.goal.createdAt ?? 0) }
    let total = list.reduce(0) { $0 + ($1.goal.costUsd ?? 0) }
    let unknown = list.contains { $0.goal.costUnknown == true } ? " + 알 수 없는 비용" : ""
    return (list, "목표 \(list.count)개 · 비용 합계 \(String(format: "$%.2f", total))\(unknown)")
}

/// 목표를 넣거나 바꾼다. 창마다 같은 목표를 알리므로 늦게 온 옛 소식으로 되돌리지 않는다.
func mergeGoal(_ list: [GoalState], _ new: GoalState) -> [GoalState] {
    guard let i = list.firstIndex(where: { $0.connId == new.connId && $0.id == new.id }) else { return list + [new] }
    if let a = list[i].goal.updatedAt, let b = new.goal.updatedAt, b < a { return list }
    var out = list
    out[i] = new
    return out
}

extension [GoalState] {
    /// 그 채팅의 마지막 목표.
    func of(_ chat: ChatState) -> GoalState? {
        filter { $0.connId == chat.connId && $0.goal.workspaceId == chat.workspaceId && $0.goal.chatId == chat.chatId }
            .max { ($0.goal.createdAt ?? 0) < ($1.goal.createdAt ?? 0) }
    }
}

// MARK: 스크롤

/// 대화 끝을 따라갈지. 내용이 늘어난 것과 사용자가 위로 올린 것을 구분한다.
struct TailFollow: Equatable {
    /// 보이는 창을 기준으로 한 내용의 위 끝과 아래 끝, 창의 높이.
    struct Metrics: Equatable { var top: CGFloat; var bottom: CGFloat; var height: CGFloat }

    private(set) var following = true
    /// 끝까지 남은 거리.
    private(set) var distance: CGFloat = 0
    private var last: Metrics?

    var showsJump: Bool { !following && distance > 80 }

    /// 자리가 바뀔 때마다 부른다. byUser는 손으로 밀고 있거나 민 힘으로 움직이는 중인지. 끝으로 옮겨야 하면 true.
    mutating func moved(_ m: Metrics, byUser: Bool) -> Bool {
        defer { last = m }
        distance = m.bottom - m.height
        if distance <= 8 { following = true; return false }
        // 내용의 위 끝이 내려왔다 = 위로 올려 읽는다. 손을 대지 않았으면 줄 높이를 다시 재며 흔들린 것이다.
        if byUser, let last, m.top > last.top + 0.5 { following = false }
        return following && !byUser
    }

    mutating func jump() { following = true }
}
