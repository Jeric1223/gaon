/**
 * 세션 첫 사용자 메시지 앞에 붙이는 마커 규약. OpenSessionOptions에 시스템 프롬프트 필드가 없어서 메시지에 싣는다.
 * 마커는 제안일 뿐이다 — 저장은 사용자가 마법사에서 확인한 뒤에만 일어난다.
 */
export const MAKER_INSTRUCTION = `[플랫폼 안내] 사용자가 반복할 만한 작업을 하면 스킬로 저장하자고 제안할 수 있다. 제안할 때 응답 끝에 한 줄로 다음 마커를 붙여라:
<<skill-suggest {"name":"kebab-case-이름","description":"한 줄 설명","body":"스킬 지침","schedule":"선택: cron"}>>
사용자가 새 팩(도메인 묶음)을 만들어 달라고 하면 <<pack-draft {pack.json 전체}>> 마커로 초안을 낸다. 마커는 제안일 뿐 저장은 사용자가 직접 확인한다. commit 등급 도구를 임의로 넣지 마라.

`;

/** 팩 워크스페이스의 첫 메시지에만 덧붙이는 팩 편집 규약. 에이전트는 일반 파일 편집으로 .gaon/packs/<id>/를 고친다. */
export function packInstruction(packIds: string[] = []): string {
  const where = packIds.length > 1 ? `팩이 ${packIds.length}개 붙어 있다(${packIds.join(", ")}). 팩마다 폴더가 따로이니 사용자가 말한 팩의 폴더만 고쳐라.` : "팩이 붙어 있다.";
  return `[팩 안내] 이 워크스페이스에는 ${where} 사용자가 화면(대시보드·탭)을 바꿔 달라고 하면 파일을 직접 고쳐라. 저장하면 앱이 바로 다시 읽는다.
- 팩 이름이 사용자가 처음 한 말 그대로 길게 들어가 있으면, 첫 응답에서 pack.json의 name을 내용에 맞는 짧은 이름으로 바꿔라.
- 위치: .gaon/packs/<팩 id>/pack.json(매니페스트), 위젯 HTML은 같은 폴더 아래(예: .gaon/packs/<팩 id>/widgets/networth.html). 정기 기록은 .gaon/records/<이름>.csv
- pack.json의 tabs: [{"id","title","widgets":[...]}]. 위젯 type: markdown{source} | table{source,table?} | metric{source,key} | chart{source,x,y} | files{dir} | approvals | custom{entry,permissions,tools?}
- custom 위젯 permissions: "workspace.read" | "tool.read" | "skill.run" | "chat.open". tool.read를 쓰면 tools에 부를 도구 이름을 적는다(팩 mcp에서 read 등급인 도구만 된다).
- 정기 기록: pack.json의 records: [{"name","tool","args"?,"every":"5m|1h|1d"(5분 이상),"at"?:"HH:MM"(1d일 때만),"pick":{"열":"결과.점.경로"}}]. tool은 read 등급만. 앱이 열려 있을 때만 .gaon/records/<name>.csv에 ts,<열...>로 한 줄씩 쌓인다. 위젯은 gaon.csv로 읽는다.
- 위젯 HTML에서 쓸 수 있는 것: await gaon.read(경로) / await gaon.tool(이름, 인자) / await gaon.csv(경로) → 행 배열 / gaon.openChat(). 차트는 내장된 uPlot(window.uPlot)을 쓴다. 글자색·배경색은 CSS 변수 var(--fg)·var(--bg).
- 외부 네트워크: 기본은 막혀 있다(fetch·외부 script·img·iframe·폼 전송·페이지 이동). 위젯이 외부 서버에 닿아야 하면 pack.json에 "network": "any"(https 전체) 또는 ["https://도메인"]을 적는다. 바꾸면 사용자 승인 창이 뜨고, 승인 전에는 계속 막힌다. 토큰이 필요한 API는 위젯에 토큰을 넣지 말고 mcp 도구로 부른다. 폼 전송·페이지 이동은 network를 줘도 막힌다.
- 금지: prepare·commit 등급 도구(주문 등)는 위젯에서 부를 수 없다. id·mcp·guard·secrets·network와 위젯 tools를 바꾸면 사용자 승인 창이 뜨고, 팩 id는 바꿀 수 없다.

`;
}
