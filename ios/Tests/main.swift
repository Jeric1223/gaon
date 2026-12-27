import Foundation

// Models.swift, Feed.swift, PairLink.swift, TerminalScreen.swift(Foundation만 씀)를 UI 없이 맥 네이티브로 컴파일해 돌리는 로직 검사. check.sh가 실행한다.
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
if case .tool(_, _, let name, let status) = c.items[2] { expect(name == "Bash" && status == "completed", "완료 이벤트의 빈 name은 이전 이름 유지") } else { expect(false, "tool 아님") }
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

// 터미널 화면: 줄바꿈·\r 덮어쓰기·백스페이스·이스케이프 시퀀스 제거
var t = TerminalScreen()
t.append("hello\r\nworld")
expect(t.text == "hello\nworld", "\r\n은 줄바꿈 하나")
t.append("\r진행 1/3")
t.append("\r진행 2/3")
expect(t.text == "hello\n진행 2/3", "\r만 오면 현재 줄을 덮어쓴다")
t.append("\u{8}\u{8}XY")
expect(t.text == "hello\n진행 2XY", "백스페이스는 한 글자 지움")
var e = TerminalScreen()
e.append("\u{1b}[1;32mgreen\u{1b}[0m \u{1b}]0;title\u{7}ok\u{1b}]0;t2\u{1b}\\!\u{1b}(B")
expect(e.text == "green ok!", "색·OSC·문자셋 시퀀스 제거: \(e.text)")
var split = TerminalScreen()
split.append("a\u{1b}["); split.append("31mb")
expect(split.text == "ab", "시퀀스가 조각으로 나뉘어 와도 처리")
var capped = TerminalScreen(cap: 10)
capped.append(String(repeating: "x", count: 25))
expect(capped.text.count == 10, "상한을 넘으면 앞을 버린다")
capped.reset()
expect(capped.text.isEmpty && !capped.exited, "reset")

if failed == 0 { print("로직 검사 통과") } else { print("실패 \(failed)건"); exit(1) }
