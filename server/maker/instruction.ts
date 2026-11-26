/**
 * 세션 첫 사용자 메시지 앞에 붙이는 마커 규약. OpenSessionOptions에 시스템 프롬프트 필드가 없어서 메시지에 싣는다.
 * 마커는 제안일 뿐이다 — 저장은 사용자가 마법사에서 확인한 뒤에만 일어난다.
 */
export const MAKER_INSTRUCTION = `[플랫폼 안내] 사용자가 반복할 만한 작업을 하면 스킬로 저장하자고 제안할 수 있다. 제안할 때 응답 끝에 한 줄로 다음 마커를 붙여라:
<<skill-suggest {"name":"kebab-case-이름","description":"한 줄 설명","body":"스킬 지침","schedule":"선택: cron"}>>
사용자가 새 팩(도메인 묶음)을 만들어 달라고 하면 <<pack-draft {pack.json 전체}>> 마커로 초안을 낸다. 마커는 제안일 뿐 저장은 사용자가 직접 확인한다. commit 등급 도구를 임의로 넣지 마라.

`;
