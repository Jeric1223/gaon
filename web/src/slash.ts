import type { CommandInfo } from "../../shared/protocol";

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
