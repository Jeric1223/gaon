// Git 패널의 "덩어리 버리기". 사용자의 수정을 지우는 동작이라, 화면이 본 그대로일 때만 작업 파일의 그 줄 범위를 바꾼다.
// index는 쓰지 않는다: 올린 변경과 겹치는 덩어리는 거부한다. git apply 대신 직접 끼워 넣어 범위 밖은 바이트 그대로다.
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile, chmod } from "node:fs/promises";
import path from "node:path";
import { root, runRaw } from "./status";

export type Discardable = { rev: string; kind: "hunk" | "newFile" | "deleted"; staged?: number[] } | { reason: string };

const MAX_SIZE = 1024 * 1024;
/** 화면(parseUnifiedDiff)이 보여 주는 줄 수. 넘으면 다 보지 못한 덩어리가 있다. */
const MAX_LINES = 600;
const DIFF = ["--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty"];

class Refused extends Error {}
const refuse = (reason: string): never => {
  throw new Refused(reason);
};

const hash = (...parts: (string | Buffer)[]) => parts.reduce((h, p) => h.update(p).update("\0"), createHash("sha256")).digest("hex");
const utf8 = (b: Buffer) => Buffer.from(b.toString("utf8"), "utf8").equals(b);

interface Line {
  sign: " " | "-" | "+";
  /** latin1로 읽은 줄(바이트 그대로), 줄바꿈 제외. */
  text: string;
  noEol?: true;
}
interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: Line[];
}

function parse(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let current: Hunk | undefined;
  for (const raw of patch.split("\n")) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (h) {
      current = { oldStart: Number(h[1]), oldCount: Number(h[2] ?? 1), newStart: Number(h[3]), newCount: Number(h[4] ?? 1), lines: [] };
      hunks.push(current);
    } else if (current && raw.startsWith("\\")) {
      const last = current.lines.at(-1);
      if (last) last.noEol = true;
    } else if (current && (raw[0] === " " || raw[0] === "-" || raw[0] === "+")) {
      current.lines.push({ sign: raw[0], text: raw.slice(1) });
    }
  }
  return hunks;
}

/** 올린 변경(HEAD 기준 범위)이 덩어리의 HEAD 쪽 범위에 닿는가. */
function touches(hunk: Hunk, staged: Hunk[]): boolean {
  if (!staged.length) return false;
  if (hunk.oldCount === 0) return true;
  const from = hunk.oldStart;
  const to = from + hunk.oldCount - 1;
  // 줄 수가 0인 올린 변경은 oldStart 줄 뒤에 끼워 넣은 것이다.
  return staged.some((s) => (s.oldCount ? s.oldStart <= to && s.oldStart + s.oldCount - 1 >= from : s.oldStart >= from - 1 && s.oldStart <= to));
}

/** path가 저장소 안의 평범한 상대 경로인지 확인하고 절대 경로를 돌려준다. 있는 상위 폴더는 링크를 풀어도 안이어야 한다. */
async function inside(top: string, file: string): Promise<string> {
  const abs = path.resolve(top, file);
  if (!file || file.includes("\0") || path.isAbsolute(file) || path.relative(top, abs) !== path.normalize(file) || !abs.startsWith(top + path.sep)) refuse("저장소 밖 경로입니다");
  if (file.split("/").some((p) => p.toLowerCase() === ".git")) refuse(".git 안의 파일은 바꾸지 않습니다");
  const realTop = await realpath(top);
  for (let dir = path.dirname(abs); ; dir = path.dirname(dir)) {
    const real = await realpath(dir).catch(() => null);
    if (!real) continue;
    if (real !== path.join(realTop, path.relative(top, dir))) refuse("링크를 거치는 경로라 바꾸지 않습니다");
    return abs;
  }
}

const blank = (v: string | undefined) => v === "unspecified" || v === "unset";

async function analyze(dir: string, file: string) {
  const top = await root(dir);
  const abs = await inside(top, file);
  const git = (...args: string[]) => runRaw(top, args);
  const status = (await git("--literal-pathspecs", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=dirty", "--", file)).toString("utf8");
  const xy = status.slice(0, 2);
  if (!status || status.slice(3).split("\0")[0] !== file) refuse("바뀐 것이 없습니다. 새로고침해 주세요");
  if (/U|AA|DD/.test(xy)) refuse("충돌이 난 파일입니다. 충돌을 먼저 푸세요");
  if (/[RC]/.test(xy)) refuse("이름을 바꾸거나 복사한 파일은 덩어리로 버릴 수 없습니다");

  const attrs = (await git("check-attr", "-z", "filter", "working-tree-encoding", "ident", "--", file)).toString("utf8").split("\0");
  if ([attrs[2], attrs[5], attrs[8]].some((v) => !blank(v))) refuse("필터(Git LFS 등)나 변환 설정이 걸린 파일은 버릴 수 없습니다");
  const headMode = /^(\d+) /.exec((await git("--literal-pathspecs", "ls-tree", "HEAD", "--", file).catch(() => Buffer.alloc(0))).toString("utf8"))?.[1];
  if (headMode === "120000") refuse("심볼릭 링크는 버릴 수 없습니다");
  if (headMode === "160000") refuse("서브모듈은 버릴 수 없습니다");

  const s = await lstat(abs).catch(() => null);
  if (s?.isSymbolicLink()) refuse("심볼릭 링크는 버릴 수 없습니다");
  if (s && !s.isFile()) refuse("파일이 아닙니다");
  if (s && s.nlink > 1) refuse("하드 링크가 있는 파일은 버릴 수 없습니다");
  if (s && s.size > MAX_SIZE) refuse("파일이 너무 큽니다");
  const bytes = s ? await readFile(abs) : null;
  if (bytes && (bytes.includes(0) || !utf8(bytes))) refuse("바이너리이거나 UTF-8이 아닌 파일은 버릴 수 없습니다");
  const mode = s ? s.mode & 0o7777 : headMode === "100755" ? 0o755 : 0o644;
  const staged = xy[0] !== " " && xy[0] !== "?";

  if (xy === "??") return { top, abs, bytes: bytes!, mode, kind: "newFile" as const, rev: hash("new", bytes!), hunks: [], staged: [] as number[] };
  if (!headMode) refuse("올린 새 파일입니다. 먼저 내린(−) 뒤 버리세요");
  if (!bytes) {
    if (staged) refuse("올린 변경이 있는 파일입니다. 먼저 내린(−) 뒤 되살리세요");
    const blob = await git("cat-file", "--filters", `HEAD:${file}`);
    if (blob.includes(0) || !utf8(blob)) refuse("바이너리이거나 UTF-8이 아닌 파일은 버릴 수 없습니다");
    return { top, abs, bytes: null, mode, kind: "deleted" as const, rev: hash("deleted", blob), blob, hunks: [], staged: [] as number[] };
  }
  if (xy[1] === " ") refuse("올린 변경만 있습니다. 먼저 내린(−) 뒤 버리세요");
  const patch = await git(...DIFF, "HEAD", "-U3", "--", file);
  if (/^Binary files /m.test(patch.toString("latin1"))) refuse("바이너리 파일은 버릴 수 없습니다");
  const hunks = parse(patch.toString("latin1"));
  if (!hunks.length) refuse("버릴 줄 변경이 없습니다(권한만 바뀐 파일 등)");
  if (hunks.reduce((n, h) => n + h.lines.length, 0) > MAX_LINES) refuse("변경이 너무 길어 화면에 다 보이지 않으므로 버릴 수 없습니다");
  const cached = staged ? parse((await git(...DIFF, "--cached", "-U0", "--", file)).toString("latin1")) : [];
  return { top, abs, bytes, mode, kind: "hunk" as const, rev: hash("hunk", patch, bytes), hunks, staged: hunks.flatMap((h, i) => (touches(h, cached) ? [i] : [])) };
}

/** 화면에 버튼을 둘지와, 누를 때 함께 보낼 표. diff를 읽기 전에 불러야 그사이의 변화가 거부로 끝난다. */
export async function discardable(dir: string, file: string): Promise<Discardable> {
  try {
    const a = await analyze(dir, file);
    return { rev: a.rev, kind: a.kind, ...(a.staged.length ? { staged: a.staged } : {}) };
  } catch (e) {
    return { reason: e instanceof Refused ? e.message : "이 파일은 덩어리로 버릴 수 없습니다" };
  }
}

/**
 * 화면에 보낼 diff와 버리기 표를 같은 상태에서 읽는다. 읽는 사이에 파일이 바뀌면 다시 읽는다.
 * 표만 먼저 읽으면 새 diff에 옛 표가 붙어, 사용자가 본 것을 눌러도 거부된다.
 */
export async function diffWithDiscard<T>(dir: string, file: string, read: () => Promise<T>): Promise<{ diff: T; discard: Discardable }> {
  let before = await discardable(dir, file);
  for (let attempt = 1; ; attempt++) {
    const diff = await read();
    const after = await discardable(dir, file);
    if (JSON.stringify(after) === JSON.stringify(before)) return { diff, discard: after };
    if (attempt === 3) return { diff, discard: { reason: "파일이 바뀌는 중입니다. 잠시 뒤에 다시 확인해 주세요" } };
    before = after;
  }
}

/** bytes(latin1)에서 덩어리의 새 쪽 줄을 HEAD 쪽 줄로 바꾼다. 새 쪽이 파일과 다르면 거부한다. */
function splice(file: string, hunk: Hunk): string {
  const lines = file.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const side = (skip: "-" | "+") => hunk.lines.filter((l) => l.sign !== skip).map((l) => l.text + (l.noEol ? "" : "\n")).join("");
  // 줄 수가 0이면 newStart 줄 "뒤"다.
  const start = hunk.newCount === 0 ? hunk.newStart : hunk.newStart - 1;
  const here = lines.slice(start, start + hunk.newCount).join("");
  let now = side("-");
  let before = side("+");
  // autocrlf: diff에는 LF로 보이지만 작업 파일은 CRLF다.
  const crlf = (t: string) => t.replace(/\n/g, "\r\n");
  if (here !== now && here === crlf(now)) [now, before] = [crlf(now), crlf(before)];
  if (here !== now) refuse("화면에 보인 내용과 파일이 달라 바꾸지 않았습니다");
  return lines.slice(0, start).join("") + before + lines.slice(start + hunk.newCount).join("");
}

export async function discardHunk(dir: string, want: { path: string; hunk: number; rev: string }): Promise<void> {
  const a = await analyze(dir, want.path);
  if (a.rev !== want.rev) refuse("화면에 보인 뒤에 파일이 바뀌어 바꾸지 않았습니다. 다시 확인해 주세요");
  if (a.kind === "newFile") {
    if (want.hunk !== 0) refuse("없는 덩어리입니다");
    return rm(a.abs);
  }
  if (a.kind === "deleted") {
    if (want.hunk !== 0) refuse("없는 덩어리입니다");
    await mkdir(path.dirname(a.abs), { recursive: true });
    // 그사이 다시 생겼으면 덮지 않는다.
    return writeFile(a.abs, a.blob, { flag: "wx", mode: a.mode });
  }
  const hunk = a.hunks[want.hunk] ?? refuse("없는 덩어리입니다");
  if (a.staged.includes(want.hunk)) refuse("올린 변경과 겹치는 덩어리입니다. 먼저 내린(−) 뒤 버리세요");
  const next = Buffer.from(splice(a.bytes!.toString("latin1"), hunk), "latin1");
  const tmp = `${a.abs}.gaon-${randomUUID().slice(0, 8)}`;
  try {
    await writeFile(tmp, next, { flag: "wx" });
    await chmod(tmp, a.mode);
    if (!(await readFile(a.abs)).equals(a.bytes!)) refuse("그사이 파일이 바뀌어 바꾸지 않았습니다");
    await rename(tmp, a.abs);
  } finally {
    await rm(tmp, { force: true });
  }
}
