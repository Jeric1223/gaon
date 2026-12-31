// Claude Code가 남기는 대화 기록(~/.claude/projects/<폴더>/<세션 id>.jsonl)을 읽어 지난 세션 목록과 내용을 만든다.
import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { stripMentions } from "../db/mentionBlock";
import type { SessionHit, SessionSummary, TranscriptItem } from "../../shared/protocol";
import { claudeEvents, isPrompt } from "../harness/manager";

/** Claude Code가 작업 폴더별 기록 폴더 이름을 만드는 방식. */
export const projectDirName = (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, "-");

type Line = {
  type?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  /** 압축(/compact) 뒤 CLI가 넣은 요약. 사용자가 보낸 글이 아니다. */
  isCompactSummary?: boolean;
  uuid?: string;
  aiTitle?: string;
  customTitle?: string;
  parent_tool_use_id?: string | null;
  message?: { content?: unknown };
};

export const userText = (content: unknown) =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text as string).join("\n")
      : "";

/** 첫 메시지에서 가온의 안내문(strip)과 그 뒤에 붙는 도구·팩 안내(빈 줄로 끝나는 덩어리)를 걷어낸다. */
export function stripIntro(text: string, strip: string): string {
  if (!strip || !text.startsWith(strip)) return text;
  return text.slice(strip.length).replace(/^(\[(팩|도구) 안내\][\s\S]*?\n\n)+/, "");
}

/** strip: 첫 메시지 앞에 가온이 붙인 안내문(사용자가 쓴 글이 아니다). */
export function parseTranscript(text: string, strip = ""): { title: string; items: TranscriptItem[] } {
  const items: TranscriptItem[] = [];
  let ai = "";
  let custom = "";
  for (const raw of text.split("\n")) {
    let l: Line;
    try {
      l = JSON.parse(raw) as Line;
    } catch {
      continue;
    }
    if (l.type === "ai-title" && l.aiTitle) ai = l.aiTitle;
    if (l.type === "custom-title" && l.customTitle) custom = l.customTitle;
    if (l.isMeta || l.isSidechain || (l.type !== "user" && l.type !== "assistant")) continue;
    if (l.type === "user") {
      let t = userText(l.message?.content);
      t = stripMentions(stripIntro(t, strip));
      // 되돌리기 기준이 되는 uuid는 사용자가 보낸 글에만 싣는다.
      const uuid = l.uuid && !l.isCompactSummary && isPrompt(l.message?.content) ? l.uuid : undefined;
      if (t.trim()) items.push({ type: "user", text: t, ...(uuid ? { uuid } : {}) });
    }
    items.push(...claudeEvents({ ...l, type: l.type }));
  }
  const first = items.find((i) => i.type === "user");
  return { title: custom || ai || (first?.type === "user" ? first.text.slice(0, 80) : ""), items };
}

interface Opts {
  /** 기록 폴더들의 부모. 기본은 CLAUDE_CONFIG_DIR(없으면 ~/.claude)/projects. */
  root?: string;
  strip?: string;
}
export const rootOf = (o: Opts) => o.root ?? path.join(process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), ".claude"), "projects");
const ID = /^[0-9a-f-]{36}$/;
// 목록은 앞부분만 읽는다(긴 세션은 수십 MB). 제목·첫 질문은 대개 여기 있다.
const HEAD_BYTES = 128 * 1024;
const LIMIT = 30;

async function head(file: string) {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    await fh.close();
  }
}

/** 최근에 수정한 세션부터. 사용자 글이 하나도 없는 기록은 뺀다. */
export async function listClaudeSessions(cwd: string, o: Opts = {}): Promise<SessionSummary[]> {
  const dir = path.join(rootOf(o), projectDirName(cwd));
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".jsonl") && ID.test(n.slice(0, -6)));
  const files = await Promise.all(names.map(async (n) => ({ id: n.slice(0, -6), file: path.join(dir, n), mtime: (await stat(path.join(dir, n))).mtimeMs })));
  files.sort((a, b) => b.mtime - a.mtime);
  const out: SessionSummary[] = [];
  for (const f of files) {
    if (out.length >= LIMIT) break;
    const { title } = parseTranscript(await head(f.file), o.strip);
    if (title) out.push({ id: f.id, title, updatedAt: f.mtime });
  }
  return out;
}

/** 이어 열 세션의 지난 대화. id가 세션 id 형식이 아니거나 파일이 없으면 null. */
export async function readClaudeSession(cwd: string, id: string, o: Opts = {}) {
  if (!ID.test(id)) return null;
  const text = await readFile(path.join(rootOf(o), projectDirName(cwd), `${id}.jsonl`), "utf8").catch(() => null);
  return text === null ? null : parseTranscript(text, o.strip);
}

const SNIP = 30;

/** 사용자 글과 응답 본문에서 query를 찾는다(대소문자 무시). 최근 수정순, 최대 LIMIT개. 도구 입력·서브에이전트는 보지 않는다. */
export async function searchClaudeSessions(cwd: string, query: string, o: Opts = {}): Promise<SessionHit[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  // jsonl 안에서는 따옴표·역슬래시·줄바꿈이 이스케이프돼 있으니 같은 모양으로 먼저 걸러 파싱을 줄인다.
  const raw = JSON.stringify(q).slice(1, -1);
  const dir = path.join(rootOf(o), projectDirName(cwd));
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".jsonl") && ID.test(n.slice(0, -6)));
  const files = await Promise.all(names.map(async (n) => ({ id: n.slice(0, -6), file: path.join(dir, n), mtime: (await stat(path.join(dir, n))).mtimeMs })));
  files.sort((a, b) => b.mtime - a.mtime);
  const out: SessionHit[] = [];
  for (const f of files) {
    if (out.length >= LIMIT) break;
    const text = await readFile(f.file, "utf8").catch(() => "");
    if (!text.toLowerCase().includes(raw)) continue;
    const { title, items } = parseTranscript(text, o.strip);
    for (const it of items) {
      if (it.type !== "user" && it.type !== "text") continue;
      const body = it.text.replace(/\s+/g, " ");
      const at = body.toLowerCase().indexOf(q);
      if (at < 0) continue;
      const from = Math.max(0, at - SNIP);
      const to = Math.min(body.length, at + q.length + SNIP);
      out.push({ id: f.id, title, updatedAt: f.mtime, snippet: (from > 0 ? "…" : "") + body.slice(from, to) + (to < body.length ? "…" : "") });
      break;
    }
  }
  return out;
}

/** 그 폴더에 이 세션의 기록 파일이 있는가(한 번이라도 대화했는가). */
export async function hasClaudeSession(cwd: string, id: string, o: Opts = {}): Promise<boolean> {
  return stat(path.join(rootOf(o), projectDirName(cwd), `${id}.jsonl`)).then(() => true, () => false);
}

/**
 * 세션 기록 원문의 from 바이트부터 마지막 줄바꿈까지(실행 기록용, 기록은 덧붙기만 한다). 파일이 from보다 짧으면 처음부터 읽는다.
 * 돌려주는 from은 실제로 읽은 시작, next는 다음에 이어 읽을 곳. id가 세션 id 형식이 아니거나 파일이 없으면 null.
 */
export async function rawClaudeSession(cwd: string, id: string, from = 0, o: Opts = {}): Promise<{ text: string; from: number; next: number } | null> {
  if (!ID.test(id)) return null;
  const fh = await open(path.join(rootOf(o), projectDirName(cwd), `${id}.jsonl`), "r").catch(() => null);
  if (!fh) return null;
  try {
    const { size } = await fh.stat();
    const start = size < from ? 0 : from;
    const buf = Buffer.alloc(size - start);
    const { bytesRead } = await fh.read(buf, 0, buf.length, start);
    const end = buf.subarray(0, bytesRead).lastIndexOf(10) + 1;
    return { text: buf.toString("utf8", 0, end), from: start, next: start + end };
  } finally {
    await fh.close();
  }
}

/** Connection deps.history에 그대로 넘기는 묶음. */
export const claudeHistory = {
  list: (cwd: string, strip: string) => listClaudeSessions(cwd, { strip }),
  read: (cwd: string, id: string, strip: string) => readClaudeSession(cwd, id, { strip }),
  search: (cwd: string, query: string, strip: string) => searchClaudeSessions(cwd, query, { strip }),
  has: (cwd: string, id: string) => hasClaudeSession(cwd, id),
  raw: (cwd: string, id: string, from: number) => rawClaudeSession(cwd, id, from),
};
