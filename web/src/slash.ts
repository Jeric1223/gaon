import type { CommandInfo, SessionSummary } from "../../shared/protocol";

/** 입력이 "/이름" 만으로 돼 있으면(아직 공백·슬래시가 더 없음) 검색어, 아니면 null. */
export function slashQuery(text: string): string | null {
  const m = /^\/([\w:.-]*)$/.exec(text);
  return m ? m[1]!.toLowerCase() : null;
}

/** 앞부분이 맞는 이름 → 중간이 맞는 이름 순. */
export function filterCommands(list: CommandInfo[], query: string): CommandInfo[] {
  const q = query.toLowerCase();
  const head = list.filter((c) => c.name.toLowerCase().startsWith(q));
  const mid = list.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q));
  return [...head, ...mid];
}

/** "/resume" 또는 "/resume 검색어"면 검색어, 아니면 null. */
export function resumeQuery(text: string): string | null {
  const m = /^\/resume(?:[ \t]+(.*))?$/i.exec(text);
  return m ? (m[1] ?? "").trim() : null;
}

/** /resume 목록: 이미 탭으로 열린 세션은 빼고 제목으로 거른다. */
export function resumable(list: SessionSummary[], query: string, open: Set<string>): SessionSummary[] {
  const q = query.toLowerCase();
  return list.filter((s) => !open.has(s.id) && s.title.toLowerCase().includes(q));
}

/** "/goal 할 일"이면 할 일("/goal"뿐이면 ""), 아니면 null. */
export function goalQuery(text: string): string | null {
  const m = /^\/goal(?:\s+([\s\S]*))?$/i.exec(text);
  return m ? (m[1] ?? "").trim() : null;
}

/** 읽어 온 이슈를 목표 글로 옮긴다. gh issue view는 PR 번호도 읽으므로 주소로 가른다. */
export const issueGoal = (i: { number: number; title: string; body: string; url: string }) =>
  `${i.url.includes("/pull/") ? "PR" : "이슈"} #${i.number}: ${i.title}\n${i.url}\n\n${i.body}`;
