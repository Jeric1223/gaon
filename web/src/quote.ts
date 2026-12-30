// 파일·diff에서 고른 코드를 채팅 입력창에 넣을 글로 만든다(⌘L).

/** 코드 안에 ```가 있어도 블록이 깨지지 않게, 안에 나온 가장 긴 ` 줄보다 하나 긴 울타리를 쓴다. */
export function fence(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  return "`".repeat(longest + 1);
}

const range = (from: number, to: number) => (from === to ? `${from}` : `${from}-${to}`);

/** 편집기에서 고른 줄. 확장자를 코드 블록 언어로 쓴다. */
export function quoteCode(q: { path: string; from: number; to: number; text: string; worktree?: string }): string {
  const name = q.path.slice(q.path.lastIndexOf("/") + 1);
  const lang = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  const f = fence(q.text);
  return `\`${q.worktree ? `${q.worktree}: ` : ""}${q.path}:${range(q.from, q.to)}\`\n${f}${lang}\n${q.text}\n${f}`;
}

export type DiffRow = { line: number; kind: "add" | "del" | "ctx"; text: string };

/** diff에서 고른 줄. 줄 범위는 새 쪽(지운 줄만 골랐으면 옛 쪽) 번호. 고른 줄이 없으면 null. */
export function quoteDiff(path: string, rows: DiffRow[]): string | null {
  if (!rows.length) return null;
  const kept = rows.filter((r) => r.kind !== "del");
  const nums = (kept.length ? kept : rows).map((r) => r.line);
  const body = rows.map((r) => `${r.kind === "add" ? "+" : r.kind === "del" ? "-" : " "}${r.text}`).join("\n");
  const f = fence(body);
  return `\`${path}:${range(Math.min(...nums), Math.max(...nums))}\` 변경\n${f}diff\n${body}\n${f}`;
}

/** 편집기에서 고른 줄 전체. 다음 줄 맨 앞에서 끝나면 그 줄은 빼고, 고른 게 없으면 커서가 있는 줄. */
export function selectedLines(state: { selection: { main: { from: number; to: number; empty: boolean } }; doc: { lineAt(pos: number): { number: number; from: number; to: number } }; sliceDoc(from: number, to: number): string }): { from: number; to: number; text: string } {
  const sel = state.selection.main;
  const first = state.doc.lineAt(sel.from);
  let last = state.doc.lineAt(sel.to);
  if (!sel.empty && last.from === sel.to && last.number > first.number) last = state.doc.lineAt(sel.to - 1);
  return { from: first.number, to: last.number, text: state.sliceDoc(first.from, last.to) };
}

export const TERMINAL_MAX_CHARS = 20_000;
export const REPLY_MAX_CHARS = 4_000;

/** 터미널에서 가져온 글. 길면 뒤쪽(최근 출력)을 남긴다. */
export function quoteTerminal(text: string): string {
  let body = text;
  if (body.length > TERMINAL_MAX_CHARS) body = body.slice(-TERMINAL_MAX_CHARS).replace(/^[\uDC00-\uDFFF]/, "");
  const cut = text.length - body.length;
  const f = fence(body);
  return `${cut ? `(앞부분 ${cut.toLocaleString()}자를 잘랐습니다)\n` : ""}${f}\n${body}\n${f}`;
}

/** 대화에서 고른 부분을 `>` 인용으로. */
export function quoteReply(text: string): string {
  const all = text.replace(/^\n+|\s+$/g, "");
  const cut = all.length > REPLY_MAX_CHARS;
  const body = cut ? `${all.slice(0, REPLY_MAX_CHARS).replace(/[\uD800-\uDBFF]$/, "")}\n…(뒤를 잘랐습니다)` : all;
  return body.split("\n").map((line) => `> ${line}`.trimEnd()).join("\n") + "\n";
}
