// 분업 하위 작업(또는 비서의 worktree 목표)의 변경을 비교하고, 사용자가 누른 하나를 현재 가지에 합친다.
// 누른 쓰기라 commit.ts처럼 filter·훅을 막지 않는다(--no-verify를 쓰지 않는다). reset --hard·clean도 쓰지 않는다.
import { execFile } from "node:child_process";
import { copyFile, lstat, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SquadCompare, SquadFile, SquadSeen } from "../../shared/protocol";
import { parseUnifiedDiff } from "./diff";

const ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", LC_ALL: "C" };
// 커밋·합치기 훅(lint 등)이 오래 걸릴 수 있다.
const TIMEOUT = 300_000;
const MAX_LIST = 1000;
const MAX_DIFFS = 100;
// 비교는 보기만 하므로 index를 쓸 때 도는 훅도 끈다.
const QUIET = ["-c", "core.hooksPath=/dev/null"];

interface Result {
  code: number;
  out: string;
  err: string;
}
const git = (cwd: string, args: string[], env: Record<string, string> = {}) =>
  new Promise<Result>((resolve) =>
    execFile("git", ["-c", "core.quotePath=false", "-c", "core.fsmonitor=false", "--literal-pathspecs", ...args], { cwd, env: { ...ENV, ...env }, timeout: TIMEOUT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }, (e, out, err) =>
      resolve({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, out, err: err || (e?.message ?? "") }),
    ),
  );
const ok = async (cwd: string, args: string[], env: Record<string, string> = {}) => {
  const r = await git(cwd, args, env);
  if (r.code !== 0) throw new Error((r.err || r.out).trim().slice(0, 2000));
  return r.out;
};
const one = async (cwd: string, args: string[]) => (await ok(cwd, args)).trim();
const exists = (p: string) => lstat(p).then(() => true, () => false);
const gitPath = async (cwd: string, name: string) => path.resolve(cwd, await one(cwd, ["rev-parse", "--git-path", name]));

export interface Target {
  /** 현재 폴더(사용자가 연 워크스페이스). */
  dir: string;
  /** 하위 작업의 가지(gaon/<이름>). */
  branch: string;
  /** 그 worktree. 지웠으면 없고 가지만 본다. */
  worktree?: string;
  /** 무엇의 worktree인가. 글(커밋 제목·오류)만 달라진다. 없으면 분업. */
  kind?: "분업" | "비서";
}
const words = (t: Target) => (t.kind === "비서" ? { kind: "비서", changed: "목표의 worktree가", folder: "목표의 worktree", branch: "목표의 가지" } : { kind: "분업", changed: "하위 작업이", folder: "하위 작업 폴더", branch: "하위 가지" });

/** 진행 중인 merge·rebase 등. 있으면 시작하지 않고, 건드리지도 않는다. */
async function inProgress(cwd: string): Promise<string | undefined> {
  for (const [file, name] of [["MERGE_HEAD", "merge"], ["rebase-merge", "rebase"], ["rebase-apply", "rebase"], ["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"]] as const)
    if (await exists(await gitPath(cwd, file))) return name;
}

/** worktree의 지금 내용(커밋 안 한 것·새 파일 포함, 무시 파일 제외)을 임시 index로 떠서 트리로 만든다. 실제 index와 파일은 그대로다. */
async function snapshot(wt: string, folder: string): Promise<string> {
  const tmp = await mkdtemp(path.join(tmpdir(), "gaon-index-"));
  try {
    const index = path.join(tmp, "index");
    const real = await gitPath(wt, "index");
    const at = await stat(real);
    await copyFile(real, index);
    // git은 index의 수정 시각으로 "다시 읽어야 할 파일"을 가리므로 시각도 옮긴다.
    await utimes(index, at.atime, at.mtime);
    const env = { GIT_INDEX_FILE: index };
    const read = await git(wt, [...QUIET, "read-tree", "-m", "HEAD"], env);
    if (read.code !== 0) throw new Error(`${folder}에 해결하지 않은 충돌이 있어 비교할 수 없습니다`);
    await ok(wt, [...QUIET, "add", "-A"], env);
    return (await ok(wt, [...QUIET, "write-tree"], env)).trim();
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

interface State {
  top: string;
  /** 받을 현재 가지. HEAD가 분리돼 있으면 빈 글. */
  into: string;
  head: string;
  tip: string;
  tree: string;
  base: string;
}

async function state(t: Target): Promise<State> {
  const top = await one(t.dir, ["rev-parse", "--show-toplevel"]);
  const tip = (await git(top, ["rev-parse", "--verify", "--quiet", `refs/heads/${t.branch}`])).out.trim();
  if (!tip) throw new Error(`가지 ${t.branch}가 없습니다`);
  if (t.worktree) {
    const on = (await git(t.worktree, ["symbolic-ref", "-q", "--short", "HEAD"])).out.trim();
    if (on !== t.branch) throw new Error(`${words(t).folder}가 다른 가지(${on || "분리된 HEAD"})에 있어 비교할 수 없습니다`);
    const busy = await inProgress(t.worktree);
    if (busy) throw new Error(`${words(t).folder}에 진행 중인 ${busy}가 있습니다. 끝낸 뒤에 다시 해 주세요`);
  }
  const into = (await git(top, ["symbolic-ref", "-q", "--short", "HEAD"])).out.trim();
  const head = await one(top, ["rev-parse", "HEAD"]);
  // 비교 기준은 현재 가지와의 merge-base: 합치면 실제로 들어올 것만 보인다.
  const base = await one(top, ["merge-base", head, tip]);
  const tree = t.worktree ? await snapshot(t.worktree, words(t).folder) : await one(top, ["rev-parse", `${tip}^{tree}`]);
  return { top, into, head, tip, tree, base };
}

async function changes(top: string, from: string, to: string, renames = true): Promise<SquadFile[]> {
  const fields = (await ok(top, ["diff-tree", "-r", "-z", "--no-commit-id", renames ? "-M" : "--no-renames", "--name-status", from, to])).split("\0");
  const list: SquadFile[] = [];
  for (let i = 0; i + 1 < fields.length; ) {
    const status = fields[i++]![0] as SquadFile["status"];
    const from_ = status === "R" || status === "C" ? fields[i++]! : undefined;
    list.push({ status, path: fields[i++]!, ...(from_ && { from: from_ }) });
  }
  return list;
}

/** 현재 가지에 pending을 합친 트리. 작업 폴더와 index를 건드리지 않는다. */
async function tryMerge(s: State): Promise<{ tree: string; conflicts: string[] }> {
  // 커밋 안 한 변경까지 담은, 어느 가지에도 걸지 않은 커밋.
  const pending = s.tree === (await one(s.top, ["rev-parse", `${s.tip}^{tree}`])) ? s.tip : await one(s.top, ["commit-tree", s.tree, "-p", s.tip, "-m", "gaon preview"]);
  const r = await git(s.top, ["merge-tree", "--write-tree", "--name-only", "--no-messages", s.head, pending]);
  if (r.code > 1) throw new Error(`합칠 수 있는지 확인하지 못했습니다: ${r.err.trim().slice(0, 500)}`);
  const [tree = "", ...files] = r.out.split("\n").filter(Boolean);
  return { tree, conflicts: r.code === 1 ? [...new Set(files)] : [] };
}

export async function compareSquadTask(t: Target): Promise<SquadCompare> {
  const s = await state(t);
  const files = await changes(s.top, s.base, s.tree);
  const uncommitted = new Set((await changes(s.top, s.tip, s.tree, false)).map((f) => f.path));
  const binary = new Set(
    (await ok(s.top, ["diff-tree", "-r", "-z", "--no-commit-id", "--no-renames", "--numstat", s.base, s.tree]))
      .split("\0")
      .flatMap((row) => (row.startsWith("-\t-\t") ? [row.slice(4)] : [])),
  );
  const listed = files.slice(0, MAX_LIST);
  for (const f of listed) {
    if (uncommitted.has(f.path) || (f.from && uncommitted.has(f.from))) f.uncommitted = true;
    if (binary.has(f.path)) f.binary = true;
    // 무시 규칙에 걸리는데 담긴 파일(git add -f로 커밋한 비밀 등)은 눈에 띄게 한다.
    if (f.status !== "D" && (await git(s.top, ["check-ignore", "-q", "--no-index", `./${f.path}`])).code === 0) f.ignored = true;
  }
  const diffs = [];
  for (const f of listed.filter((f) => !f.binary).slice(0, MAX_DIFFS)) {
    const patch = await ok(s.top, ["diff-tree", "-p", "-M", "--no-commit-id", "--no-color", "--no-ext-diff", "--no-textconv", "-r", s.base, s.tree, "--", ...(f.from ? [f.from] : []), f.path]);
    const diff = parseUnifiedDiff(f.path, patch, { created: f.status === "A" });
    if (diff) diffs.push(diff);
  }
  return {
    branch: t.branch,
    into: s.into,
    head: s.head,
    tip: s.tip,
    tree: s.tree,
    files: listed,
    diffs,
    ...((files.length > listed.length || listed.length > MAX_DIFFS) && { truncated: true as const }),
    conflicts: files.length ? (await tryMerge(s)).conflicts : [],
  };
}

const tracked = async (top: string, p: string) => (await ok(top, ["ls-tree", "HEAD", "--", p])).trim();

/** 합치면 덮이거나 사라질, git이 모르는(무시 파일 포함) 파일. git은 무시 파일을 말없이 덮어쓴다. */
async function collisions(top: string, head: string, merged: string): Promise<string[]> {
  const incoming = await changes(top, head, merged, false);
  const removed = new Set(incoming.filter((f) => f.status === "D").map((f) => f.path.toLowerCase()));
  const found = new Set<string>();
  for (const { path: p } of incoming.filter((f) => f.status === "A")) {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join("/");
      const s = await lstat(path.join(top, parent)).catch(() => undefined);
      if (s && !s.isDirectory() && !(await tracked(top, parent))) found.add(parent);
    }
    // 대소문자만 바꾸는 이름 변경은 macOS에서 같은 파일로 보인다.
    if (removed.has(p.toLowerCase()) || !(await exists(path.join(top, p)))) continue;
    for (const other of (await ok(top, ["ls-files", "--others", "-z", "--", p])).split("\0").filter(Boolean)) found.add(other);
    if (!(await tracked(top, p)) && !(await lstat(path.join(top, p))).isDirectory()) found.add(p);
  }
  return [...found];
}

/** 하위 worktree의 커밋 안 한 변경(무시 파일 제외)을 보여 준 그대로 그 가지에 커밋한다. 훅이 막으면 index를 되돌린다. */
async function commitTask(wt: string, tree: string, message: string, w: ReturnType<typeof words>): Promise<string> {
  const index = await gitPath(wt, "index");
  const before = await readFile(index);
  const restore = () => writeFile(index, before);
  try {
    // HEAD에서 다시 올린다. 전에 `add -f`로 올려 둔 무시 파일(.env 등)은 빠진다.
    await ok(wt, ["reset", "-q"]);
    await ok(wt, ["add", "-A"]);
    if ((await one(wt, ["write-tree"])) !== tree) throw new Error(`확인한 뒤 ${w.folder}가 바뀌었습니다. 다시 비교해 주세요`);
    const r = await git(wt, ["commit", "-q", "-m", message]);
    if (r.code !== 0) throw new Error(`${w.branch}에 커밋하지 못해(훅 등) 합치지 않았습니다:\n${(r.err || r.out).trim().slice(0, 2000)}`);
  } catch (e) {
    await restore();
    throw e;
  }
  if ((await one(wt, ["rev-parse", "HEAD^{tree}"])) !== tree) throw new Error(`커밋 훅이 내용을 바꿔 합치지 않았습니다. 바뀐 커밋은 ${w.branch}에 남았습니다. 다시 비교해 확인해 주세요`);
  return one(wt, ["rev-parse", "HEAD"]);
}

const status = (top: string) => ok(top, ["status", "--porcelain", "-z", "--untracked-files=all"]);

/** 합치기가 중간에 멈췄을 때 원래대로. 되돌리지 못했으면 지금 상태를 글로 돌려준다. */
async function restore(top: string, before: { into: string; head: string; status: string }, tip: string): Promise<string | undefined> {
  const mergeHead = (await git(top, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"])).out.trim();
  // 우리가 시작한 합치기만 거둔다.
  const abort = mergeHead === tip ? await git(top, ["merge", "--abort"]) : undefined;
  const head = await one(top, ["rev-parse", "HEAD"]);
  const busy = await inProgress(top);
  const now = await status(top);
  if (head === before.head && !busy && now === before.status) return;
  return [
    `지금 상태: 가지 ${before.into}, HEAD ${head.slice(0, 10)}${head === before.head ? "(그대로)" : `(원래 ${before.head.slice(0, 10)})`}`,
    busy && `진행 중인 ${busy}가 남아 있습니다`,
    abort && abort.code !== 0 && `merge --abort 실패: ${abort.err.trim().slice(0, 500)}`,
    now !== before.status && `작업 폴더가 합치기 전과 다릅니다:\n${now.split("\0").filter(Boolean).slice(0, 20).join("\n")}`,
  ].filter(Boolean).join("\n");
}

export interface Merged {
  into: string;
  commit: string;
  tree: string;
  warning?: string;
}

/** 본 것(seen)과 지금이 같을 때만 합친다. 실패하면 던진다. committed는 하위 가지에 커밋을 만든 뒤에 부른다. */
export async function mergeSquadTask(t: Target, name: string, seen: SquadSeen, committed: () => void = () => {}): Promise<Merged> {
  const top0 = await one(t.dir, ["rev-parse", "--show-toplevel"]);
  const busy = await inProgress(top0);
  if (busy) throw new Error(`현재 폴더에 진행 중인 ${busy}가 있어 합치지 않았습니다. 끝낸 뒤에 다시 해 주세요`);
  const s = await state(t);
  if (!s.into) throw new Error("HEAD가 분리돼 있어 합치지 않았습니다. 가지를 고른 뒤 다시 해 주세요");
  if (s.into !== seen.into || s.head !== seen.head || s.tip !== seen.tip || s.tree !== seen.tree) throw new Error(`확인한 뒤 현재 가지나 ${words(t).changed} 바뀌었습니다. 다시 확인해 주세요`);
  if (!(await changes(s.top, s.base, s.tree)).length) throw new Error("합칠 변경이 없습니다");
  if ((await ok(s.top, ["status", "--porcelain", "--untracked-files=no"])).trim()) throw new Error("현재 폴더에 커밋하지 않은 변경이 있어 합치지 않았습니다. 커밋하거나 치운 뒤 다시 해 주세요");
  const preview = await tryMerge(s);
  if (preview.conflicts.length) throw new Error(`충돌이 나서 합치지 않았습니다. 아무것도 바꾸지 않았습니다:\n${preview.conflicts.join("\n")}`);
  const hit = await collisions(s.top, s.head, preview.tree);
  if (hit.length) throw new Error(`git이 모르는 파일과 겹쳐 합치지 않았습니다. 파일은 그대로입니다:\n${hit.slice(0, 20).join("\n")}`);

  let tip = s.tip;
  if (s.tree !== (await one(s.top, ["rev-parse", `${tip}^{tree}`]))) {
    // worktree를 지웠으면 tree가 tip과 같아 여기 오지 않는다.
    tip = await commitTask(t.worktree!, s.tree, `${words(t).kind}: ${name}`, words(t));
    committed();
  }

  const before = { into: s.into, head: s.head, status: await status(s.top) };
  // --no-ff: 늘 합치기 커밋을 만들어 훅이 돌고 무엇을 합쳤는지 남는다. 가지 이름이 아니라 본 커밋을 합친다.
  const r = await git(s.top, ["merge", "--no-ff", "--no-squash", "--no-autostash", "--commit", "--no-edit", "-m", `${words(t).kind} 합치기: ${name} (${t.branch})`, tip]);
  const parents = (await one(s.top, ["rev-list", "--parents", "-n", "1", "HEAD"])).split(" ");
  const done = parents[1] === s.head && parents[2] === tip;
  if (!done) {
    const reason = (r.err || r.out).trim().slice(0, 2000);
    const broken = await restore(s.top, before, tip);
    throw new Error(broken ? `합치기가 실패했고 원래대로 되돌리지 못했습니다.\n${broken}\n\n${reason}` : `합치기가 실패해 원래 상태로 되돌렸습니다:\n${reason}`);
  }
  const changed = (await one(s.top, ["rev-parse", "HEAD^{tree}"])) !== preview.tree || (await status(s.top)) !== before.status;
  return { into: s.into, commit: parents[0]!, tree: s.tree, ...(changed && { warning: "합쳤지만 훅이 내용이나 작업 폴더를 더 바꿨습니다. Git 패널에서 확인해 주세요" }) };
}
