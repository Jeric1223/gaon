import Foundation

// Models.swift, PairLink.swift, TerminalScreen.swift(Foundation만 씀)를 UI 없이 맥 네이티브로 컴파일해 돌리는 로직 검사. check.sh가 실행한다.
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
