import Foundation

// Models.swift, Feed.swift, ChatLogic.swift, Outbox.swift, Markdown.swift, PairLink.swift, TerminalLogic.swift, Changes.swift, Theme.swift(Foundation만 씀)를 UI 없이 맥 네이티브로 컴파일해 돌리는 로직 검사. check.sh가 실행한다.
var failed = 0
@MainActor func expect(_ ok: Bool, _ what: String, line: Int = #line) {
    if !ok { failed += 1; print("FAIL(\(line)): \(what)") }
}
func item(_ json: String) -> WireItem { try! JSONDecoder().decode(WireItem.self, from: Data(json.utf8)) }

// 링크
let l = PairLink("gaon://pair?host=192.168.0.5,100.64.0.2&port=7778&ticket=abc_-1")
expect(l?.hosts == ["192.168.0.5", "100.64.0.2"] && l?.port == 7778 && l?.ticket == "abc_-1", "정상 링크")
expect(PairLink("  gaon://pair?host=h&port=1&ticket=t\n") != nil, "앞뒤 공백 허용")
expect(PairLink("http://pair?host=h&port=1&ticket=t") == nil, "scheme이 gaon이 아님")
expect(PairLink("gaon://other?host=h&port=1&ticket=t") == nil, "host가 pair가 아님")
expect(PairLink("gaon://pair?host=h&port=99999&ticket=t") == nil, "포트 범위 밖")
expect(PairLink("gaon://pair?host=&port=1&ticket=t") == nil, "호스트 없음")
expect(PairLink("gaon://pair?host=h&port=1") == nil, "티켓 없음")

for bad in ["evil.com/x", "a@evil.com", "h%23", "h%3Fq", "h%20h", "192.168.0.5,evil.com%2Fpair"] {
    expect(PairLink("gaon://pair?host=\(bad)&port=1&ticket=t") == nil, "주소가 아닌 글자: \(bad)")
}
expect(PairLink("gaon://pair?host=fd7a:115c::1,my-mac.local&port=1&ticket=t")?.hosts == ["fd7a:115c::1", "my-mac.local"], "IPv6와 이름 주소")

// 앱을 연 주소: 형식이 틀려도 조용히 넘기지 않고 이유를 보인다
let opened = IncomingLink(url: URL(string: "gaon://pair?host=192.168.0.5,100.64.0.2&port=7778&ticket=t")!)
expect(opened.link?.hosts.count == 2, "열린 주소에서 링크를 읽음")
expect(IncomingLink(url: URL(string: "gaon://pair?host=h")!).link == nil, "틀린 주소는 링크 없음")
expect(opened.id != IncomingLink(url: URL(string: "gaon://pair?host=192.168.0.5,100.64.0.2&port=7778&ticket=t")!).id, "같은 주소로 다시 열어도 새로 확인")

// 실패 안내는 원인마다 다르다
let reasons = [PairError.badLink, .badCode, .rejected, .unreachable].compactMap(\.errorDescription)
expect(reasons.count == 4 && Set(reasons).count == 4, "잘못된 링크·잘못된 QR·만료·닿지 않음을 따로 안내")

// 대화: text 조각은 한 말풍선으로, tool은 id로 짝을 맞춘다
var c = ChatState(connId: "c", workspaceId: "/w", chatId: "main")
c.apply(item(#"{"type":"user","text":"q"}"#))
c.apply(item(#"{"type":"text","text":"안"}"#))
c.apply(item(#"{"type":"text","text":"녕"}"#))
expect(c.items.count == 2 && c.busy, "user + 합친 assistant, 응답 중")
if case .assistant(_, let t) = c.items[1] { expect(t == "안녕", "text 조각 합침") } else { expect(false, "assistant 아님") }
c.apply(item(#"{"type":"tool","id":"t1","name":"Bash","status":"started"}"#))
c.apply(item(#"{"type":"tool","id":"t1","name":"","status":"completed"}"#))
expect(c.items.count == 3, "started/completed가 한 줄")
if case .tool(_, _, let name, let status, _) = c.items[2] { expect(name == "Bash" && status == "completed", "완료 이벤트의 빈 name은 이전 이름 유지") } else { expect(false, "tool 아님") }
c.apply(item(#"{"type":"text","text":"끝"}"#))
expect(c.items.count == 4, "도구 뒤의 text는 새 말풍선")
c.apply(item(#"{"type":"done"}"#))
expect(!c.busy, "done이면 응답 끝")
c.apply(item(#"{"type":"context","tokens":10}"#))
expect(c.items.count == 4, "context는 그리지 않음")
c.apply(item(#"{"type":"error","kind":"failed","message":"boom"}"#))
if case .error(_, let m) = c.items.last! { expect(m == "boom", "error 메시지") } else { expect(false, "error 아님") }
expect(Set(c.items.map(\.id)).count == c.items.count, "아이템 id 유일")

// 서버 메시지 디코딩
let snap = #"{"type":"phone.snapshot","conns":[{"connId":"a","workspaces":[{"workspaceId":"/w","name":"w","chats":[{"chatId":"main","busy":true,"items":[{"type":"user","text":"hi"}],"pending":[{"id":"p","tool":"Bash","input":{"cmd":"ls"}}]}]}]}]}"#
let m = try? JSONDecoder().decode(WireServerMsg.self, from: Data(snap.utf8))
expect(m?.conns?.first?.workspaces.first?.chats.first?.pending.first?.tool == "Bash", "snapshot 디코딩(input은 무시)")
let ev = #"{"type":"phone.event","connId":"a","msg":{"type":"chat.event","workspaceId":"/w","chatId":"main","event":{"type":"text","text":"x"}}}"#
expect((try? JSONDecoder().decode(WireServerMsg.self, from: Data(ev.utf8)))?.msg?.event?.text == "x", "event 디코딩")

// 질문(AskUserQuestion): input.questions를 읽고, 모양이 다르면 일반 권한 카드로 둔다
let askJSON = #"{"type":"phone.snapshot","conns":[{"connId":"a","workspaces":[{"workspaceId":"/w","name":"w","chats":[{"chatId":"main","busy":true,"items":[],"pending":[{"id":"q1","tool":"AskUserQuestion","input":{"questions":[{"question":"어느 쪽?","header":"방식","multiSelect":true,"options":[{"label":"A","description":"첫째"},{"label":"B"}]}]}},{"id":"q2","tool":"AskUserQuestion","input":{"questions":[{"question":"x","options":[{"nolabel":1}]}]}},{"id":"p1","tool":"Bash","input":"ls"}]}]}]}]}"#
let askMsg = try? JSONDecoder().decode(WireServerMsg.self, from: Data(askJSON.utf8))
expect(askMsg != nil, "input이 객체가 아니어도 스냅샷이 디코딩된다")
let askPending = (askMsg?.conns?.first?.workspaces.first?.chats.first?.pending ?? []).map { PendingPermission($0) }
expect(askPending.count == 3, "pending 3건")
if askPending.count == 3 {
    let q = askPending[0].questions
    expect(q?.count == 1 && q?[0].question == "어느 쪽?" && q?[0].header == "방식" && q?[0].multiSelect == true, "질문 필드")
    expect(q?[0].options.map(\.label) == ["A", "B"] && q?[0].options[0].description == "첫째", "선택지")
    expect(askPending[1].questions == nil, "선택지에 label이 없으면 질문으로 보지 않음")
    expect(askPending[2].questions == nil, "AskUserQuestion이 아닌 도구는 질문이 아님")
}
expect(joinAnswer(["A", "B"], typed: "  ") == "A, B", "고른 것만")
expect(joinAnswer(["A"], typed: " 직접 ") == "A, 직접", "고른 것 + 직접 입력")
expect(joinAnswer([], typed: "") == "", "아무것도 없으면 빈 답")

// 권한 카드의 내용: 명령이 먼저, 나머지도 빠지지 않고, 자르면 잘랐다고 적는다
func detail(_ input: String) -> String? {
    let w = try! JSONDecoder().decode(WirePending.self, from: Data(#"{"id":"p","tool":"Bash","input":\#(input)}"#.utf8))
    return PendingPermission(w).detail
}
expect(detail(#"{"description":"지우기","command":"rm -rf build","timeout":5000}"#) == "rm -rf build\ndescription: 지우기\ntimeout: 5000", "명령을 맨 앞에")
expect(detail(#"{"file_path":"/a.ts","edits":[{"old":"x"}]}"#) == "/a.ts\nedits: [{old: x}]", "파일과 중첩된 값")
expect(detail(#"{"query":"select 1"}"#) == "query: select 1", "모르는 도구는 항목 이름을 함께")
expect(detail(#""ls""#) == "ls" && detail("null") == nil && detail("{}") == nil, "글·없음·빈 객체")
let long = describeInput(.object(["command": .string(String(repeating: "a", count: 30))]), limit: 10)
expect(long == "aaaaaaaaaa\n… (20자 더 있음)", "긴 명령은 잘랐다고 알림: \(long ?? "")")

// 피드: 답이 필요함 / 진행 중 / 최근 완료
func chat(_ id: String, busy: Bool = false, at: Double? = nil, asks: Int = 0, said: String? = "q") -> ChatState {
    var c = ChatState(connId: "c", workspaceId: "/w", chatId: id)
    if let said { c.apply(item(#"{"type":"user","text":"\#(said)"}"#)) }
    c.busy = busy; c.updatedAt = at
    c.pending = (0..<asks).map { PendingPermission(id: "\(id)-\($0)", tool: "Bash", server: nil, input: nil) }
    return c
}
let feed = Feed([WorkspaceState(connId: "c", workspaceId: "/w", name: "w", chats: [
    chat("old", at: 10), chat("ask", busy: true, at: 5, asks: 2), chat("run", busy: true, at: 20), chat("new", at: 30), chat("resumed"), chat("empty", said: nil),
])])
expect(feed.asks.map { $0.permission.id } == ["ask-0", "ask-1"], "권한 요청을 하나씩")
expect(feed.working.map(\.chat.chatId) == ["run"], "답을 기다리는 채팅은 진행 중에 겹쳐 넣지 않음")
expect(feed.recent.map(\.chat.chatId) == ["new", "old"], "최근 것부터, 시각을 모르는 것은 넣지 않음")
expect(Feed([WorkspaceState(connId: "c", workspaceId: "/w", name: "w", chats: (0..<30).map { chat("\($0)", at: Double($0)) })]).recent.count == 10, "최근 완료는 10개까지")

// 이름과 검색
var named = chat("p1a2b3", said: #"\n  로그인 고쳐줘\n둘째"#)
expect(named.name == "로그인 고쳐줘", "내부 id 대신 첫 메시지: \(named.name)")
named.title = "맥 이름"
expect(named.name == "맥 이름", "맥에서 준 이름이 먼저")
expect(chat("x", said: nil).name == "새 채팅", "말한 게 없으면 새 채팅")
let spaces = [WorkspaceState(connId: "c", workspaceId: "/w", name: "Gaon", chats: [named, chat("b", said: "배포")]), WorkspaceState(connId: "c", workspaceId: "/x", name: "other", chats: [chat("c", said: "Deploy")])]
expect(search(spaces, " ").map(\.chats.count) == [2, 1], "빈 검색은 전부")
expect(search(spaces, "맥 이").map(\.chats.count) == [1], "이름으로")
expect(search(spaces, "deploy").map(\.name) == ["other"], "본문을 대소문자 없이")
expect(search(spaces, "gaon").map(\.chats.count) == [2], "워크스페이스 이름이면 그 안을 모두")
expect(search(spaces, "없는말").isEmpty, "맞는 것이 없음")

// 안 읽음: 처음 붙었을 때 있던 것은 읽은 것으로 치고, 그 뒤에 끝난 것만 표시한다
var marks = ReadMarks()
expect(!marks.isUnread(chat("a", at: 10)), "첫 스냅샷 전에는 표시하지 않음")
expect(marks.begin([chat("a", at: 10)]), "처음 한 번 기준을 잡음")
expect(!marks.begin([chat("a", at: 99)]), "다시 붙을 때는 기준을 바꾸지 않음")
expect(!marks.isUnread(chat("a", at: 10)) && marks.isUnread(chat("a", at: 11)), "그 뒤의 답은 안 읽음")
expect(!marks.isUnread(chat("a", busy: true, at: 11)), "응답 중에는 아직 아님")
expect(marks.isUnread(chat("later", at: 5)), "나중에 생긴 채팅의 답도 안 읽음")
expect(marks.see(chat("a", at: 11)) && !marks.isUnread(chat("a", at: 11)), "보면 읽음")
expect(!marks.see(chat("a", at: 11)), "달라진 게 없으면 저장하지 않음")
expect((try? JSONDecoder().decode(ReadMarks.self, from: JSONEncoder().encode(marks))) == marks, "저장했다 읽어도 같음")

// 지난 시간
let t0 = 1_000_000_000_000.0
expect([0, 59, 60, 3599, 3600, 86399, 86400, 86400 * 9].map { ago(t0, now: t0 + $0 * 1000) } == ["방금", "방금", "1분", "59분", "1시간", "23시간", "1일", "9일"], "지난 시간")
expect(ago(t0, now: t0 - 5000) == "방금", "맥 시계가 조금 빨라도 방금")

// 새 이벤트와 사용량 디코딩
let use = try? JSONDecoder().decode(WireServerMsg.self, from: Data(#"{"type":"phone.event","connId":"a","at":5,"msg":{"type":"usage","claude":{"fiveHour":12.5,"scoped":{"label":"Opus","percent":3},"resets":{"fiveHour":9}}}}"#.utf8))
expect(use?.at == 5 && use?.msg?.claude == UsageLimits(fiveHour: 12.5, weekly: nil, scoped: .init(label: "Opus", percent: 3), resets: .init(fiveHour: 9)), "사용량: 없는 값은 비워 둠")

// 전송 큐: 채팅별 FIFO
var q = SendQueue()
q.enqueue("a", key: "k1"); q.enqueue("b", key: "k1"); q.enqueue("c", key: "k2")
expect(q.list("k1") == ["a", "b"] && q.list("k2") == ["c"], "채팅별로 쌓임")
q.remove(at: 0, key: "k1")
expect(q.list("k1") == ["b"], "항목 제거")
q.remove(at: 5, key: "k1")
expect(q.list("k1") == ["b"], "범위 밖 제거는 무시")
expect(q.next("k1") == "b" && q.next("k1") == nil, "next는 앞에서부터 꺼내고 비면 nil")
expect(q.list("k2") == ["c"], "다른 채팅은 그대로")

// 터미널 연결: 크기를 알고 붙은 뒤에만 열고, 크기가 바뀌면 알리고, 끊겼다 붙으면 다시 연다
typealias TSize = TerminalLink.Size
var tl = TerminalLink()
expect(tl.sized(cols: 50, rows: 30) == nil, "붙기 전에는 열지 않는다")
expect(tl.connected("c1") == .open(TSize(cols: 50, rows: 30)), "붙으면 아는 크기로 연다")
expect(tl.connected("c1") == nil && tl.sized(cols: 50, rows: 30) == nil, "같은 상태는 다시 보내지 않는다")
expect(tl.sized(cols: 50, rows: 14) == .resize(TSize(cols: 50, rows: 14)), "키보드로 줄면 resize")
expect(tl.sized(cols: 0, rows: 14) == nil && tl.sized(cols: 50, rows: 1001) == nil && tl.size == TSize(cols: 50, rows: 14), "말이 안 되는 크기는 버린다")
expect(tl.connected(nil) == nil && tl.sized(cols: 50, rows: 30) == nil, "끊긴 동안에는 보내지 않는다")
expect(tl.connected("c1") == .open(TSize(cols: 50, rows: 30)), "다시 붙으면 마지막 크기로 다시 연다")
tl.exit()
expect(tl.exited && tl.sized(cols: 50, rows: 20) == nil && tl.connected(nil) == nil && tl.connected("c1") == nil, "셸이 끝나면 저절로 다시 열지 않는다")
expect(tl.restart() == .open(TSize(cols: 50, rows: 20)) && !tl.exited, "사용자가 누르면 새로 연다")
var early = TerminalLink()
expect(early.connected("c1") == nil && early.sized(cols: 40, rows: 20) == .open(TSize(cols: 40, rows: 20)), "크기를 나중에 알아도 연다")
expect(early.connected("c2") == .open(TSize(cols: 40, rows: 20)) && early.connected("c2") == nil, "맥 창이 바뀌면 끊긴 적이 없어도 새 창에 다시 연다")
early.exit(); expect(early.connected("c3") == nil && early.restart() == .open(TSize(cols: 40, rows: 20)), "끝난 셸은 창이 바뀌어도 눌러야 연다")
expect(TerminalPalette.light.ansi.count == 16 && TerminalPalette.dark.ansi.count == 16, "ANSI 16색")
expect(webLink("https://a.b/c")?.host() == "a.b", "웹 주소")
for bad in ["file:///etc/passwd", "tel:119", "gaon://pair?x", "javascript:1", "https://", "a.b", ""] { expect(webLink(bad) == nil, "열지 않는 주소: \(bad)") }

// 변경 보기: 상태 글자, 줄 번호, 디코딩
func kind(_ xy: String) -> ChangedFile.Kind { ChangedFile(path: "a", xy: xy).kind }
expect(kind("??") == .added && kind("A ") == .added && kind("AM") == .added && kind(" M") == .modified && kind("MM") == .modified, "새 파일·고침")
expect(kind(" D") == .deleted && kind("R ") == .renamed && kind("UU") == .conflict && kind("AA") == .conflict && kind("DD") == .conflict, "지움·이름 바꿈·충돌")
let cf = ChangedFile(path: "src/app/로그인 화면.ts", xy: " M")
expect(cf.name == "로그인 화면.ts" && cf.folder == "src/app" && ChangedFile(path: "a", xy: "").folder == "", "파일 이름과 폴더")
let dj = #"{"type":"phone.event","connId":"a","at":1,"msg":{"type":"changes.diff","workspaceId":"/w","path":"a.ts","diff":{"path":"a.ts","added":2,"removed":1,"hunks":[{"oldStart":3,"newStart":3,"lines":[{"kind":"ctx","text":"x"},{"kind":"del","text":"y"},{"kind":"add","text":"z"},{"kind":"add","text":"w"},{"kind":"ctx","text":"v"}]},{"oldStart":20,"newStart":21,"lines":[{"kind":"add","text":"q"}]}]}}}"#
let dd = try? JSONDecoder().decode(WireServerMsg.self, from: Data(dj.utf8))
let rows = diffRows(dd!.msg!.diff!)
expect(rows.map(\.number) == [3, 4, 4, 5, 6, nil, 21], "줄 번호: \(rows.map(\.number))")
expect(rows[5].gap && rows.filter(\.gap).count == 1 && rows.map(\.id) == Array(0..<7), "덩어리 사이만 띄운다")
let cj = #"{"type":"phone.event","connId":"a","msg":{"type":"changes","workspaceId":"/w","repo":true,"branch":"main","files":[{"path":"a","xy":"??"}],"truncated":true}}"#
let cl = (try? JSONDecoder().decode(WireServerMsg.self, from: Data(cj.utf8)))?.msg
expect(cl?.files == [ChangedFile(path: "a", xy: "??")] && cl?.truncated == true && cl?.repo == true, "변경 목록 디코딩")
expect((try? JSONDecoder().decode(WireServerMsg.self, from: Data(#"{"type":"phone.snapshot","conns":[],"terminal":true}"#.utf8)))?.changes == nil, "예전 맥의 스냅샷")

let rf = (try? JSONDecoder().decode(WireServerMsg.self, from: Data(#"{"type":"phone.event","connId":"a","msg":{"type":"goal.refine","workspaceId":"/w","id":"r1","text":"다듬음"}}"#.utf8)))?.msg
expect(rf?.id == "r1" && rf?.text == "다듬음" && rf?.error == nil, "다듬기 답 디코딩")

// 마크다운: 제목·글·목록·할 일·코드·인용·표·가로줄
let md = parseMarkdown("""
# 제목 #
첫 줄
둘째 줄

- 하나
  이어진 글
  - 안쪽
- [x] 끝냄

1. 첫째
2) 둘째

```swift
let a = 1

  들여쓰기
```
> 인용
> - 안의 목록

| 이름 | 값 |
|:--|--:|
| `a|b` | 1 |
| c \\| d |

---
끝
""")
expect(md == [
    .heading(1, "제목"),
    .paragraph("첫 줄\n둘째 줄"),
    .list([.init(depth: 0, marker: "•", text: "하나\n이어진 글"), .init(depth: 1, marker: "•", text: "안쪽"), .init(depth: 0, marker: "•", text: "끝냄", done: true),
           .init(depth: 0, marker: "1.", text: "첫째"), .init(depth: 0, marker: "2.", text: "둘째")]),
    .code(language: "swift", text: "let a = 1\n\n  들여쓰기"),
    .quote([.paragraph("인용"), .list([.init(depth: 0, marker: "•", text: "안의 목록")])]),
    .table(header: ["이름", "값"], align: [.leading, .trailing], rows: [["`a|b`", "1"], ["c | d", ""]]),
    .rule,
    .paragraph("끝"),
], "마크다운 덩어리: \(md)")
expect(parseMarkdown("앞\n```js\nlet x") == [.paragraph("앞"), .code(language: "js", text: "let x")], "오는 중이라 닫히지 않은 코드")
expect(parseMarkdown("````\n```\n안\n```\n````") == [.code(language: "", text: "```\n안\n```")], "긴 울타리 안의 짧은 울타리")
expect(parseMarkdown("| a | b |") == [.paragraph("| a | b |")], "구분 줄이 오기 전의 표는 글")
expect(parseMarkdown("#태그\n2024년\n-5도\na*b") == [.paragraph("#태그\n2024년\n-5도\na*b")], "비슷하지만 아닌 것은 글 그대로")
expect(parseMarkdown("- a\n\n글") == [.list([.init(depth: 0, marker: "•", text: "a")]), .paragraph("글")], "빈 줄 뒤의 글은 목록이 아님")
expect(parseMarkdown("").isEmpty, "빈 글")
func links(_ s: String) -> [String] { inlineMarkdown(s).runs.compactMap { $0.link?.absoluteString } }
expect(links("[웹](https://a.com) [앱](gaon://pair?host=h) [파일](file:///etc) <me@a.com>") == ["https://a.com", "mailto:me@a.com"], "웹·메일 주소만 누를 수 있음")
expect(String(inlineMarkdown("**굵게** `코드`\n다음").characters) == "굵게 코드\n다음", "줄 안의 꾸밈")

// 도구: 이어진 호출을 묶고, 요약과 이름을 맥과 같은 규칙으로
var tc = ChatState(connId: "c", workspaceId: "/w", chatId: "tools")
for j in [#"{"type":"user","text":"q","imageCount":2}"#, #"{"type":"tool","id":"a","name":"Bash","status":"started","input":{"command":"ls\npwd"}}"#,
          #"{"type":"tool","id":"b","name":"mcp__git__log_all","status":"started","input":{"file_path":"/x/y.ts"}}"#, #"{"type":"tool","id":"a","name":"","status":"completed"}"#,
          #"{"type":"text","text":"끝"}"#, #"{"type":"tool","id":"c","name":"Read","status":"failed","input":{"file_path":"/x/y.ts"}}"#] { tc.apply(item(j)) }
let lines = chatLines(tc.items)
expect(lines.count == 4, "글·묶음·글·도구")
if case .tools(let g) = lines[1] {
    expect(g.map(\.label) == ["Bash", "log_all"] && g.map(\.summary) == ["ls …", "y.ts"] && g.map(\.running) == [false, true], "묶음의 이름·요약·상태: \(g)")
} else { expect(false, "묶지 않음") }
if case .user(_, _, let n) = tc.items[0] { expect(n == 2, "사진 수") }
expect(toolSummary("shell", .object(["command": .string("npm test")])) == "npm test", "Codex 명령")
expect(toolSummary("apply_patch", .object(["changes": .array([.object(["path": .string("a/b.ts")]), .object(["path": .string("c.ts")])])])) == "b.ts, c.ts", "Codex 파일 고침")
expect(toolSummary("TodoWrite", .object(["todos": .array([.object(["status": .string("completed")]), .object(["status": .string("pending")])])])) == "1/2 완료", "할 일")
expect(toolSummary("X", nil).isEmpty && toolSummary("X", .array([])).isEmpty, "모르는 입력은 비움")

// 슬래시 명령
expect(slashQuery("/Com") == "com" && slashQuery("/") == "" && slashQuery("/a b") == nil && slashQuery("a/b") == nil && slashQuery("/a/b") == nil, "슬래시 검색어")
let cmds = ["recompact", "compact", "goal"].map { SlashCommand(name: $0, kind: $0 == "goal" ? "gaon" : "harness", description: nil) }
expect(filterCommands(cmds, "com").map(\.name) == ["compact", "recompact"], "앞부분 일치 먼저")
expect(filterCommands(cmds, "").count == 2, "맥 화면 전용 명령은 뺌")
expect(commandMenu(cmds, "", goal: true).map(\.name) == ["goal", "recompact", "compact"], "goal은 맨 위에 한 번")
expect(commandMenu([], "go", goal: true).map(\.name) == ["goal"], "명령 목록이 오기 전에도 goal")
expect(commandMenu(cmds, "com", goal: true).map(\.name) == ["compact", "recompact"], "안 맞으면 goal 뺌")
expect(commandMenu(cmds, "", goal: false).map(\.name) == ["recompact", "compact"], "목표가 안 되는 채팅에는 goal 없음")

// 초안: 채팅마다 따로, 연결이 바뀌어도 남음
var dr = Drafts()
dr[chat("a")] = "쓰다 만 글"
expect(dr[chat("a")] == "쓰다 만 글" && dr[chat("b")].isEmpty, "채팅마다 따로")
let back = try! JSONDecoder().decode(Drafts.self, from: JSONEncoder().encode(dr))
expect(back[ChatState(connId: "다른 연결", workspaceId: chat("a").workspaceId, chatId: "a")] == "쓰다 만 글", "저장했다 읽고 연결 id가 바뀌어도 남음")
dr[chat("a")] = ""
expect(dr == Drafts(), "비우면 지움")
expect(appendDictation("", "말") == "말" && appendDictation("글", "말") == "글 말" && appendDictation("글\n", "말") == "글\n말" && appendDictation("글", "") == "글", "받아쓴 말 붙이기")

// 새 채팅의 선택
let ag = [AgentChoice(id: "claude", label: "Claude", installed: true, models: [ModelChoice(id: "opus", label: "Opus", efforts: ["high"]), ModelChoice(id: "haiku", label: "Haiku", efforts: [])]), AgentChoice(id: "codex", label: "Codex", installed: true, models: [])]
expect(agentChoices(ag, plain: false).count == 2 && agentChoices(ag, plain: true).map(\.id) == ["claude"], "일반 채팅은 Claude만")
expect(agentChoices([], plain: false).map(\.id) == ["claude"], "예전 맥이면 Claude")
expect(chatSettings(model: "opus", effort: "high", in: ag[0].models) == ["model": "opus", "effort": "high"], "모델과 강도")
expect(chatSettings(model: "haiku", effort: "high", in: ag[0].models) == ["model": "haiku"], "모델이 모르는 강도는 뺌")
expect(chatSettings(model: nil, effort: "high", in: ag[0].models).isEmpty && chatSettings(model: "없음", effort: nil, in: ag[0].models).isEmpty, "고르지 않았거나 없는 모델")

// 목표: 질문은 피드의 "답이 필요함"에 오르고, 같은 목표는 한 번만
func goal(_ id: String, conn: String = "c", chat: String = "a", status: String = "waiting-user", question: String? = "뭘로?", created: Double = 1, updated: Double = 1) -> GoalState {
    GoalState(connId: conn, goal: WireGoal(id: id, workspaceId: "/w", chatId: chat, text: "목표", status: status, step: 2, maxSteps: 20, costUsd: 0.5, maxUsd: 3, question: question, createdAt: created, updatedAt: updated))
}
let gw = [WorkspaceState(connId: "c", workspaceId: "/w", name: "gaon", chats: [chat("a", busy: true, at: 1), chat("b", busy: true, at: 1)])]
expect(gw[0].chats[0].workspaceId == "/w" && gw[0].chats[0].connId == "c", "검사용 채팅의 자리")
let gf = Feed(gw, goals: [goal("g", conn: "다른 창"), goal("g"), goal("p", question: nil), goal("r", status: "running")])
expect(gf.questions.map(\.id) == ["g"] && gf.questions[0].chat?.chatId == "a" && gf.waiting == 1, "질문만, 한 번만, 채팅이 보이는 쪽으로")
expect(gf.working.map(\.chat.chatId) == ["b"], "질문이 있는 채팅은 진행 중에 또 나오지 않음")
expect(Feed([], goals: [goal("h")]).questions.count == 1, "채팅이 목록에 없어도 질문은 보임")
expect(goal("g").progress == "지시 2/20 · $0.50 / $3" && goal("g").statusText == "답 대기", "진행 표시")
// 목표 카드: 지금 하는 일, 최근 것부터인 타임라인, 지난 목표
var card = goal("c", status: "running")
expect(card.nowLine == "작업 채팅이 일하고 있습니다" && card.timeline.isEmpty, "일지가 없을 때")
card.goal.log = [.init(at: 1000, step: 1, action: "instruct", note: "첫 지시"), .init(at: 2000, step: 1, action: "verify", note: "bun test: 실패"), .init(step: 2, action: "mystery", note: "?")]
expect(card.nowLine == "첫 지시", "도는 중에는 마지막 지시")
expect(card.timeline.map(\.label) == ["mystery", "완료 검사", "지시"] && card.timeline.map(\.id) == [2, 1, 0], "타임라인은 최근 것부터")
expect(card.timeline[1].failed && card.timeline[1].icon == "xmark.circle" && !card.timeline[2].failed && card.timeline[2].at == Date(timeIntervalSince1970: 1), "실패한 검사와 시각")
card.goal.status = "paused"
card.goal.pauseReason = "일시정지"
expect(card.nowLine == "일시정지", "멈춘 이유")
var elsewhere = goal("x")
elsewhere.goal.workspaceId = "/other"
let past = goalHistory([goal("old", created: 1), goal("new", created: 5), goal("다른 창", conn: "d"), elsewhere], of: card)
expect(past.list.map(\.id) == ["new", "old"] && past.summary == "목표 2개 · 비용 합계 $1.00", "지난 목표는 같은 워크스페이스만")
let merged = mergeGoal(mergeGoal([goal("g", updated: 5)], goal("g", status: "running", updated: 3)), goal("n", created: 9))
expect(merged.count == 2 && merged[0].goal.status == "waiting-user", "늦게 온 옛 소식은 무시")
expect(merged.of(chat("a"))?.id == "n", "채팅의 마지막 목표")
let gj = #"{"type":"phone.event","connId":"a","msg":{"type":"goal.update","goal":{"id":"g","workspaceId":"/w","chatId":"m","cwd":"/w","text":"t","autonomy":"auto","model":"opus","step":1,"maxSteps":5,"costUsd":0.1,"status":"paused","pauseReason":"일시정지","log":[{"at":1,"step":1,"action":"instruct","note":"n"}],"added":["더"],"verify":"true","createdAt":1,"updatedAt":2}}}"#
expect((try? JSONDecoder().decode(WireServerMsg.self, from: Data(gj.utf8)))?.msg?.goal?.log?.first?.note == "n", "목표 디코딩")
expect((try? JSONDecoder().decode(WireServerMsg.self, from: Data(gj.utf8)))?.msg?.goal.map { $0.added == ["더"] && $0.verify == "true" && $0.log?.first?.at == 1 } == true, "덧붙인 일·검사 명령·시각 디코딩")
let sj = #"{"type":"phone.snapshot","conns":[{"connId":"a","agents":[{"id":"claude","label":"Claude","installed":true,"models":[{"id":"o","label":"O","efforts":[],"defaultEffort":"x"}]}],"goals":[],"workspaces":[{"workspaceId":"/w","name":"w","plain":true,"chats":[]}]}]}"#
let sd = try? JSONDecoder().decode(WireServerMsg.self, from: Data(sj.utf8))
expect(sd?.conns?.first?.agents?.first?.models.first?.id == "o" && sd?.conns?.first?.workspaces.first?.plain == true, "에이전트와 모델 디코딩")

// 스크롤: 내용이 늘면 따라가고, 손으로 올리면 멈추고, 끝에 닿으면 다시 따라간다
var tf = TailFollow()
@MainActor func move(_ top: CGFloat, _ bottom: CGFloat, _ height: CGFloat = 500, user: Bool = false) -> Bool { tf.moved(.init(top: top, bottom: bottom, height: height), byUser: user) }
expect(!move(0, 500), "끝에 있으면 가만히")
expect(move(0, 560) && tf.following, "답이 늘면 따라감")
expect(!move(-60, 500), "따라간 뒤")
expect(move(-40, 540) && tf.following, "손대지 않고 흔들린 것은 따라감을 끊지 않음")
expect(!move(40, 600, user: true) && !tf.following && tf.showsJump, "손으로 올리면 멈추고 버튼을 보임")
expect(!move(40, 900) && !tf.following, "읽는 중에 답이 늘어도 내리지 않음")
expect(!move(-300, 560, user: true) && !tf.following && !tf.showsJump, "끝 가까이면 버튼을 감춤")
expect(!move(-355, 505, user: true) && tf.following, "끝에 닿으면 다시 따라감")
expect(!move(-355, 540, user: true) && tf.following, "손을 대고 있는 동안은 옮기지 않음")
expect(move(-355, 505, 300) && tf.following, "키보드가 올라와도 끝을 따라감")
_ = move(100, 960, 300, user: true); tf.jump()
expect(move(130, 990, 300) && tf.following, "맨 아래로를 누르면 다시 따라감")

// 전송함: 맥이 넣었다고 할 때까지 갖고 있고, 실패해도 사라지지 않으며, 다시 보내도 번호가 같다
let oc = ChatState(connId: "c1", workspaceId: "/w", chatId: "main"), oc2 = ChatState(connId: "c2", workspaceId: "/w", chatId: "main")
var ob = Outbox()
let m1 = ob.add("안녕", to: oc)
expect(ob.list(oc2).map(\.id) == [m1.id], "맥을 다시 켜 연결 id가 바뀌어도 그 채팅의 것")
expect(ob.holds(oc) && ob.failed.isEmpty, "보내는 중에는 대기열의 다음 말을 붙들어 둠")
ob.entered(sendId: m1.id.uuidString.lowercased(), fromPhone: true, workspaceId: "/w", chatId: "main", text: "안녕")
expect(ob.items.isEmpty, "번호로 확인하면 비움")
let m2 = ob.add("a", to: oc)
ob.entered(sendId: UUID().uuidString, fromPhone: true, workspaceId: "/w", chatId: "main", text: "a")
ob.entered(sendId: nil, fromPhone: false, workspaceId: "/w", chatId: "main", text: "a")
expect(ob.items.map(\.id) == [m2.id], "다른 폰이 보냈거나 맥에서 친 같은 글로 지우지 않음")
ob.lost()
expect(ob.unconfirmed == [m2.id.uuidString], "끊기면 들어갔는지 모름")
expect(ob.resend(m2.id)?.id == m2.id && ob.resend(m2.id) == nil, "같은 번호로 다시 보내고, 보내는 중에 또 누르면 무시")
ob.checked(asked: [m2.id.uuidString], entered: [])
expect(ob.item(m2.id)?.status == .sending, "다시 보내는 사이에 온 옛 답은 무시")
ob.lost(); ob.checked(asked: [m2.id.uuidString], entered: [])
expect(ob.failed.first?.reason == Outbox.notDelivered && ob.items.count == 1, "들어가지 않았으면 실패로 남음")
ob.fail(m2.id.uuidString, "응답 중입니다"); expect(ob.item(m2.id)?.reason == "응답 중입니다", "맥이 거절한 이유")
_ = ob.resend(m2.id); expect(ob.late(m2.id) && !ob.late(m2.id), "오래 답이 없으면 한 번만 다시 확인")
ob.unanswered([m2.id.uuidString]); expect(ob.item(m2.id)?.reason == Outbox.unknown, "물어도 답이 없으면 모른다고 알림")
_ = ob.resend(m2.id); ob.lost(); ob.checked(asked: [m2.id.uuidString], entered: [m2.id.uuidString])
expect(ob.items.isEmpty, "사실 들어갔던 것이면 비움")
let old = ob.add("옛 맥", to: oc); ob.entered(sendId: nil, fromPhone: true, workspaceId: "/w", chatId: "main", text: "옛 맥")
expect(ob.item(old.id) == nil, "번호를 돌려주지 않는 예전 맥은 같은 글로 확인")

// 앱을 다시 켜도 보내지 못한 것과 대기열이 남고, 다 비우면 파일도 지운다
let box = OutboxFile(url: FileManager.default.temporaryDirectory.appending(path: "gaon-\(UUID())/outbox.json"))
expect(box.load() == Outbox(), "파일이 없으면 빈 전송함")
let photo = OutgoingImage(id: UUID(), data: Data([1, 2, 3]), mediaType: "image/jpeg")
let m3 = ob.add(Outgoing(text: "사진", images: [photo]), to: oc); let m4 = ob.add("실패한 것", to: oc)
ob.fail(m4.id.uuidString, "이유"); ob.queue.enqueue("다음 말", key: oc.stableKey)
try box.save(ob)
let kept = box.load()
expect(kept.item(m3.id)?.status == .unconfirmed && kept.item(m3.id)?.message.images == [photo], "보내던 것은 확인할 것으로, 사진도 그대로")
expect(kept.item(m4.id)?.reason == "이유" && kept.queue.list(oc2.stableKey) == ["다음 말"], "실패한 것과 대기열도 남음")
try box.save(Outbox())
expect(!FileManager.default.fileExists(atPath: box.url.path), "비우면 파일을 남기지 않음")
try Data("깨짐".utf8).write(to: box.url); expect(box.load() == Outbox(), "깨진 파일은 빈 전송함")
try? FileManager.default.removeItem(at: box.url.deletingLastPathComponent())

// 전송 확인 디코딩과, 맥을 다시 켠 뒤에도 열어 둔 화면을 잇는 키
let pj = try? JSONDecoder().decode(WireServerMsg.self, from: Data(#"{"type":"phone.sent","ids":["A"],"asked":["A","B"]}"#.utf8))
expect(pj?.ids == ["A"] && pj?.asked == ["A", "B"], "phone.sent 디코딩")
let pe = try? JSONDecoder().decode(WireServerMsg.self, from: Data(#"{"type":"phone.error","message":"m","cmd":"chat.send","sendId":"A"}"#.utf8))
expect(pe?.cmd == "chat.send" && pe?.sendId == "A", "phone.error의 명령과 번호")
expect(findKeyed([oc2], oc.id)?.connId == "c2" && findKeyed([oc, oc2], oc2.id)?.connId == "c2", "연결 id만 바뀐 채팅을 찾고, 똑같은 것이 있으면 그것을")
expect(findKeyed([oc], "c9|/w|other") == nil && findKeyed([oc], "main") == nil, "다른 채팅은 찾지 않음")

// 맥을 다시 켠 직후: 창이 지난 채팅을 다 열 때까지 마지막 내용을 남긴다
func conns(_ json: String) -> [WireConn] { try! JSONDecoder().decode([WireConn].self, from: Data(json.utf8)) }
func conn(_ id: String, _ chats: String) -> String { #"{"connId":"\#(id)","workspaces":[{"workspaceId":"/w","name":"w","chats":[\#(chats)]}]}"# }
func wchat(_ id: String, _ items: String = "") -> String { #"{"chatId":"\#(id)","busy":false,"pending":[],"items":[\#(items)]}"# }
let said = #"{"type":"user","text":"안녕"}"#
var seen = ChatState(connId: "c1", workspaceId: "/w", chatId: "main"); seen.apply(item(said))
let was = [WorkspaceState(connId: "c1", workspaceId: "/w", name: "w", chats: [seen, ChatState(connId: "c1", workspaceId: "/w", chatId: "빈")])]
expect(windowComing(was, []) && windowComing(was, conns(#"[{"connId":"c2","workspaces":[]}]"#)), "창이 없거나 폴더를 아직 안 열었으면 기다림")
expect(windowComing(was, conns("[" + conn("c2", wchat("main", said)) + "]")), "채팅이 덜 열렸으면 기다림")
expect(windowComing(was, conns("[" + conn("c2", wchat("main") + "," + wchat("빈")) + "]")), "지난 대화를 아직 안 읽었으면 기다림")
expect(!windowComing(was, conns("[" + conn("c2", wchat("main", said) + "," + wchat("빈")) + "]")), "다 열렸으면 붙음(원래 빈 채팅은 비어 있어도 됨)")
expect(!windowComing(was, conns("[" + conn("c1", "") + "]")), "같은 창이면 없어진 채팅은 정말 닫은 것")
expect(!windowComing([], []), "처음 붙을 때는 기다리지 않음")

// 사용량: 빈 답은 값이 없는 것이고, 0%는 아는 값이다
func usage(_ json: String) -> UsageLimits { try! JSONDecoder().decode(UsageLimits.self, from: Data(json.utf8)) }
expect(usage("{}").isEmpty && usage(#"{"resets":{"weekly":9}}"#).isEmpty, "아는 값이 없으면 빈 것")
expect(!usage(#"{"fiveHour":0}"#).isEmpty && !usage(#"{"scoped":{"label":"Opus","percent":3}}"#).isEmpty, "하나라도 알면 보임")

// 긴 대화: 끝의 20~39줄은 늘 그리고 나머지만 보일 때 그린다
expect([0, 19, 39, 40, 59, 60, 2000].map(lazySplit) == [0, 0, 0, 20, 20, 40, 1980], "보일 때만 그릴 줄 수")


// 목표 시작: /goal 뒤의 글이 목표이고, 고른 것만 맥에 보낸다
expect(goalQuery("/goal 할 일") == "할 일" && goalQuery(" /GOAL ") == "" && goalQuery("/goals x") == nil && goalQuery("말 /goal") == nil, "goalQuery는 맥과 같음")
var gd = GoalDraft(text: "  할 일 ")
let plain = gd.message()
expect(gd.problem == nil && plain["text"] as? String == "할 일" && plain["autonomy"] as? String == "ask-user" && plain["maxSteps"] as? Int == 30, "기본값")
expect(plain["maxUsd"] == nil && plain["verify"] == nil && plain["startAt"] == nil && plain["repeat"] == nil, "비운 칸은 보내지 않음")
gd.daily = true; expect(gd.message()["repeat"] == nil, "시각이 없으면 반복하지 않음")
gd.auto = true; gd.maxUsd = "1.5"; gd.verify = " bun test "
let now = Date(timeIntervalSince1970: 1_800_000_000)
gd.startAt = now.addingTimeInterval(-60)
let later = gd.message(now: now)
expect(later["autonomy"] as? String == "auto" && later["maxUsd"] as? Double == 1.5 && later["verify"] as? String == "bun test" && later["repeat"] as? String == "daily", "고른 것")
expect((later["startAt"] as? Int ?? 0) > 1_800_000_000_000 + 80_000_000, "지난 시각은 내일")
for bad in ["", "  ", "#12"] { expect(GoalDraft(text: bad).problem != nil, "보낼 수 없는 목표: \(bad)") }
gd.maxUsd = "abc"; expect(gd.problem != nil, "숫자가 아닌 상한")
expect(permissionLabel("bypassPermissions") == "전체 허용" && permissionLabel("새것") == "새것", "권한 모드 이름")

if failed == 0 { print("로직 검사 통과") } else { print("실패 \(failed)건"); exit(1) }
