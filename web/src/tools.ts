// 도구 칩·권한 카드가 도구 입력을 사람이 읽기 좋게 보여 주기 위한 순수 함수들.
import type { ChatMessage } from "./store";

type Input = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const base = (p: string) => p.split("/").pop() ?? p;

/** mcp__<server>__<tool> → <tool> */
export function toolLabel(name: string): string {
  return name.startsWith("mcp__") ? name.split("__").slice(2).join("__") || name : name;
}

/** 칩에 붙일 한 줄 요약. 모르는 도구는 빈 문자열. */
export function toolSummary(name: string, input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const i = input as Input;
  if (name === "Bash") {
    const [first, ...rest] = str(i.command).split("\n");
    return rest.length ? `${first} …` : first!;
  }
  if (name === "Task" || name === "Agent") return i.subagent_type ? `${str(i.subagent_type)}: ${str(i.description)}` : str(i.description);
  if (name === "TodoWrite" && Array.isArray(i.todos)) return `${(i.todos as Input[]).filter((t) => t.status === "completed").length}/${i.todos.length} 완료`;
  if (i.file_path || i.notebook_path) return base(str(i.file_path || i.notebook_path));
  if (i.pattern) return str(i.pattern);
  if (i.url) return str(i.url);
  if (i.query) return str(i.query);
  return "";
}

/** 채팅의 도구 칩에 붙일 한 줄. Bash는 에이전트가 쓴 설명을 먼저 보인다. 동의 화면(권한 카드)은 실제 명령을 보이는 toolSummary를 쓴다. */
export function chipSummary(name: string, input: unknown): string {
  const described = name === "Bash" && input && typeof input === "object" ? str((input as Input).description).trim() : "";
  return described || toolSummary(name, input);
}

export interface ToolDiff {
  path: string;
  hunks: { before: string; after: string }[];
}

/** 파일을 바꾸는 도구의 이전/이후 텍스트. 그 외 도구나 입력이 모자라면 null. */
export function toolDiff(name: string, input: unknown): ToolDiff | null {
  if (!input || typeof input !== "object") return null;
  const i = input as Input;
  const path = str(i.file_path);
  if (!path) return null;
  if (name === "Edit" && typeof i.new_string === "string") return { path, hunks: [{ before: str(i.old_string), after: i.new_string }] };
  if (name === "Write" && typeof i.content === "string") return { path, hunks: [{ before: "", after: i.content }] };
  if (name === "MultiEdit" && Array.isArray(i.edits)) {
    return { path, hunks: (i.edits as Input[]).map((e) => ({ before: str(e.old_string), after: str(e.new_string) })) };
  }
  return null;
}

const DIFF_KEYS = new Set(["file_path", "old_string", "new_string", "content"]);
// Diff가 실제로 그린 값(문자열)만 "보여 줬다"고 본다.
const shown = (k: string, v: unknown) => DIFF_KEYS.has(k) && typeof v === "string";
const leftover = (o: Input) => Object.fromEntries(Object.entries(o).filter(([k, v]) => !shown(k, v)));

/** Diff로 보여 준 도구에서 Diff에 안 담긴 입력. 권한 카드가 숨김 없이 보여 주기 위함. 없으면 null. */
export function diffExtras(name: string, input: unknown): Record<string, unknown> | null {
  if (!toolDiff(name, input)) return null;
  const { edits, ...top } = input as Input;
  const rest = leftover(top);
  if (Array.isArray(edits)) {
    const inner = (edits as Input[]).map((e, index) => ({ index, ...leftover(e) })).filter((e) => Object.keys(e).length > 1);
    if (inner.length) rest.edits = inner;
  } else if (edits !== undefined) rest.edits = edits;
  return Object.keys(rest).length ? rest : null;
}

export type DiffLine = { op: " " | "-" | "+"; text: string };

/** 줄 단위 LCS diff. 도구 입력 정도의 작은 텍스트용이다. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  // lcs[i][j] = a[i..]와 b[j..]의 최장 공통 부분열 길이
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) out.push({ op: " ", text: a[i++]! }), j++;
    else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) out.push({ op: "-", text: a[i++]! });
    else out.push({ op: "+", text: b[j++]! });
  }
  while (i < a.length) out.push({ op: "-", text: a[i++]! });
  while (j < b.length) out.push({ op: "+", text: b[j++]! });
  return out;
}

export interface Question {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: { label: string; description?: string }[];
}

/** AskUserQuestion 입력의 질문 목록. 모양이 다르면 null(권한 카드로 대신 보여 준다). */
export function parseQuestions(input: unknown): Question[] | null {
  const qs = (input as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(qs) || !qs.length) return null;
  const ok = qs.every(
    (q: Input) => typeof q?.question === "string" && Array.isArray(q.options) && (q.options as Input[]).every((o) => typeof o?.label === "string"),
  );
  return ok ? (qs as Question[]) : null;
}

/** 한 질문의 답: 고른 라벨들과 직접 입력을 ", "로 잇는다(ruri와 같은 형식). */
export function joinAnswer(picked: string[], typed: string): string {
  const t = typed.trim();
  return (t ? [...picked, t] : picked).join(", ");
}

export interface Todo {
  content: string;
  status: "pending" | "in_progress" | "completed";
  /** 진행 중일 때 보일 문구("~하는 중"). 없으면 빈 문자열. */
  activeForm: string;
}

/** 채팅의 마지막 TodoWrite 목록. 없거나 입력이 깨졌거나 다 끝났으면 null(목록을 치운다). */
export function latestTodos(messages: ChatMessage[]): Todo[] | null {
  const m = messages.filter((x) => x.role === "tool" && x.text === "TodoWrite").at(-1);
  const raw = (m?.input as Input | undefined)?.todos;
  if (!Array.isArray(raw)) return null;
  const todos = (raw as Input[]).map((t): Todo => ({
    content: str(t.content),
    status: t.status === "completed" || t.status === "in_progress" ? t.status : "pending",
    activeForm: str(t.activeForm),
  }));
  return todos.some((t) => t.status !== "completed") ? todos : null;
}

/** 도구가 준 파일 경로(절대 또는 상대)를 워크스페이스 기준 경로로 바꾼다. 워크스페이스 밖이면 null(파일 탭으로 열 수 없음). */
export function workspacePath(path: string, root: string): string | null {
  if (!path.startsWith("/")) {
    const rel = path.replace(/^(\.\/)+/, "");
    return rel.split("/").includes("..") ? null : rel;
  }
  const base = root.endsWith("/") ? root : `${root}/`;
  return path.startsWith(base) ? path.slice(base.length) : null;
}
