// 저장된 준비 설정을 worktree에 실제로 적용한다: git이 무시하는 파일 복사 → 명령 실행 → 성공 표시.
// 부르는 쪽이 믿는 worktree인지와 맥에서 온 요청인지를 먼저 확인한다.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readFile, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorktreeSetup } from "../shared/protocol";
import { exec } from "./git/status";
import { runCheck } from "./goal/verify";

export const SETUP_TIMEOUT = 600_000;

export interface Progress {
  step: "copy" | "command";
  output: string;
}
export type Prepared = { ok: true } | { ok: false; message: string; output: string };

export interface PrepareOptions {
  /** 사용자가 연 폴더(복사 원본의 기준). */
  source: string;
  /** worktree 안의 같은 자리(복사 대상, 명령을 돌리는 곳). */
  cwd: string;
  setup: WorktreeSetup;
  timeoutMs?: number;
  /** 승인받은 가지의 커밋. 복사·명령 직전에 HEAD가 다르면 실행하지 않는다. */
  commit?: string;
  /** 원본을 확인한 뒤 열기 전. 테스트가 그사이 바뀌는 경우를 만든다. */
  afterCheck?: (file: string) => Promise<void>;
}

const code = (e: unknown) => (e as { code?: string }).code;
export const headOf = async (dir: string) => (await exec(dir, ["rev-parse", "HEAD"])).trim();
export const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const inside = (top: string, p: string) => {
  const rel = path.relative(top, p);
  return rel !== "" && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== ".." ? rel : undefined;
};
// "./"를 붙여 ':'로 시작하는 이름이 pathspec 문법으로 읽히지 않게 한다. 추적 중인 파일은 규칙에 걸려도 무시하는 파일이 아니다.
const ignored = (top: string, rel: string) => exec(top, ["check-ignore", "-q", `./${rel}`]).then(() => true, () => false);

/** 원본 위치들. source가 저장소 안의 하위 폴더면 worktree도 같은 자리를 쓴다. */
async function places(source: string, cwd: string) {
  const top = (await exec(source, ["rev-parse", "--show-toplevel"])).trim();
  const real = await realpath(source);
  const rel = path.relative(top, real);
  return { top, source: real, rel, wtTop: rel ? cwd.slice(0, -(rel.length + 1)) : cwd };
}

/** 성공 표시는 worktree의 git 관리 폴더에 둔다(가지 내용으로 만들 수 없다). 하위 폴더나 설정이 바뀌면 다른 표시다. */
async function marker(cwd: string, rel: string, setup: WorktreeSetup): Promise<string> {
  const admin = (await exec(cwd, ["rev-parse", "--absolute-git-dir"])).trim();
  return path.join(admin, `gaon-setup-${sha(JSON.stringify([rel, setup.command, setup.files])).slice(0, 16)}`);
}

export async function isPrepared(source: string, cwd: string, setup: WorktreeSetup): Promise<boolean> {
  try {
    const at = await places(source, cwd);
    await lstat(await marker(cwd, at.rel, setup));
    return true;
  } catch {
    return false;
  }
}

/** top에서 parts를 따라 내려가며 폴더를 만든다. 중간에 링크가 있으면 worktree 밖에 쓸 수 있어 거부한다. */
async function folders(top: string, parts: string[]): Promise<void> {
  let at = top;
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    at = path.join(at, part);
    await mkdir(at).catch((e) => {
      if (code(e) !== "EEXIST") throw e;
    });
    const s = await lstat(at);
    if (s.isSymbolicLink()) throw new Error(`대상 경로에 링크 폴더가 있어 복사하지 않습니다: ${path.relative(top, at)}`);
    if (!s.isDirectory()) throw new Error(`대상 경로가 폴더가 아닙니다: ${path.relative(top, at)}`);
  }
}

/** 링크를 끝까지 푼 실제 파일이 저장소 안의 git이 무시하는 보통 파일일 때만 그 내용을 읽는다. */
async function readSource(at: { top: string; source: string }, file: string, afterCheck?: PrepareOptions["afterCheck"]): Promise<{ data: Buffer; mode: number }> {
  const from = path.join(at.source, file);
  const real = await realpath(from).catch((e) => {
    throw new Error(code(e) === "ELOOP" ? `링크가 순환해 복사하지 않습니다: ${file}` : `복사할 파일이 없거나 링크가 깨졌습니다: ${file}`);
  });
  const rel = inside(at.top, real);
  if (!rel) throw new Error(`저장소 밖을 가리켜 복사하지 않습니다: ${file}`);
  if (rel.split(path.sep).some((p) => p.toLowerCase() === ".git")) throw new Error(`.git 안의 파일은 복사하지 않습니다: ${file}`);
  const checked = await lstat(real);
  if (!checked.isFile()) throw new Error(`보통 파일만 복사합니다: ${file}`);
  if (!(await ignored(at.top, rel))) throw new Error(`git이 무시하는 파일만 복사합니다(추적 중이거나 무시 규칙에 없음): ${file}`);
  await afterCheck?.(file);
  const changed = new Error(`확인하는 사이에 원본이 바뀌어 복사하지 않았습니다. 다시 시도해 주세요: ${file}`);
  // NONBLOCK: 그사이 FIFO로 바뀌어도 멈추지 않는다.
  const handle = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => {
    throw changed;
  });
  try {
    const opened = await handle.stat();
    // 상위 폴더가 링크로 바뀌면 NOFOLLOW로는 못 막는다. 연 파일이 방금 확인한 그 자리의 파일인지 다시 본다.
    const again = await realpath(from).catch(() => "");
    const now = await lstat(real).catch(() => undefined);
    const same = (a: { ino: number; dev: number }) => a.ino === opened.ino && a.dev === opened.dev;
    if (!opened.isFile() || again !== real || !same(checked) || !now || !same(now)) throw changed;
    return { data: await handle.readFile(), mode: opened.mode & 0o777 };
  } finally {
    await handle.close();
  }
}

/**
 * 파일들을 worktree에 복사한다. 결과는 늘 보통 파일이다. 돌려주는 값은 사람에게 보여 줄 줄.
 * 이미 있는 파일은 가온이 복사한 그대로일 때만 덮어쓴다. worktree에서 고친 것은 남긴다.
 */
async function copyFiles(opts: PrepareOptions, at: Awaited<ReturnType<typeof places>>): Promise<string[]> {
  if (!opts.setup.files.length) return [];
  const record = path.join((await exec(opts.cwd, ["rev-parse", "--absolute-git-dir"])).trim(), "gaon-setup-copied.json");
  const copied: Record<string, string> = await readFile(record, "utf8").then(JSON.parse).catch(() => ({}));
  const lines: string[] = [];
  for (const file of opts.setup.files) {
    const { data, mode } = await readSource(at, file, opts.afterCheck);
    const to = path.join(opts.cwd, file);
    const rel = path.relative(at.wtTop, to);
    await folders(at.wtTop, path.dirname(rel).split(path.sep));
    const there = await lstat(to).catch(() => undefined);
    if (there?.isSymbolicLink() || (there && !there.isFile())) throw new Error(`대상이 보통 파일이 아니라 복사하지 않습니다: ${file}`);
    // worktree의 가지에서 무시하지 않으면 복사한 비밀이 커밋될 수 있다.
    if (!(await ignored(at.wtTop, rel))) throw new Error(`worktree에서는 git이 무시하지 않는 파일이라 복사하지 않습니다(.gitignore를 커밋했는지 확인해 주세요): ${file}`);
    if (there) {
      const old = sha(await readFile(to));
      if (old === sha(data)) continue;
      if (old !== copied[rel]) {
        lines.push(`이미 있는 파일이 달라 그대로 뒀습니다: ${file}`);
        continue;
      }
      await rm(to);
    }
    // wx: 그사이 생긴 링크를 따라가 쓰지 않는다.
    await writeFile(to, data, { flag: "wx", mode });
    copied[rel] = sha(data);
    await writeFile(record, JSON.stringify(copied));
    lines.push(`복사: ${file}`);
  }
  return lines;
}

async function sameCommit(opts: PrepareOptions): Promise<void> {
  if (opts.commit && (await headOf(opts.cwd)) !== opts.commit) throw new Error("승인한 뒤 가지의 커밋이 바뀌어 실행하지 않았습니다. 다시 확인해 주세요");
}

async function run(opts: PrepareOptions, signal: AbortSignal, progress: (p: Progress) => void): Promise<Prepared> {
  let log = "";
  try {
    const at = await places(opts.source, opts.cwd);
    await folders(at.wtTop, at.rel.split(path.sep));
    const done = await marker(opts.cwd, at.rel, opts.setup);
    if (await lstat(done).then(() => true, () => false)) return { ok: true };
    await sameCommit(opts);
    progress({ step: "copy", output: "" });
    log = (await copyFiles(opts, at)).join("\n");
    if (signal.aborted) return { ok: false, message: "준비를 취소했습니다", output: log };
    if (opts.setup.command) {
      await sameCommit(opts);
      progress({ step: "command", output: log });
      const timeout = opts.timeoutMs ?? SETUP_TIMEOUT;
      const result = await runCheck(opts.cwd, opts.setup.command, undefined, timeout, signal, {
        onOutput: (tail) => progress({ step: "command", output: tail }),
      });
      log = [log, result.output].filter(Boolean).join("\n");
      if (signal.aborted) return { ok: false, message: "준비를 취소했습니다", output: log };
      if (!result.ok) {
        const message = result.timedOut ? `준비 명령이 ${Math.round(timeout / 1000)}초 안에 끝나지 않아 멈췄습니다` : `준비 명령이 실패했습니다(종료 코드 ${result.code ?? "없음"})`;
        return { ok: false, message, output: log };
      }
    }
    await writeFile(done, new Date().toISOString());
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e), output: log };
  }
}

interface Job {
  cwd: string;
  listeners: Set<(p: Progress) => void>;
  last?: Progress;
  abort: AbortController;
  done: Promise<Prepared>;
}
// 창(연결)이 여러 개여도 같은 worktree의 준비는 하나만 돈다.
const jobs = new Map<string, Job>();

/** 이 폴더 안에서 준비가 도는 중인가(worktree를 지우지 않게). */
export const preparingIn = (dir: string) => [...jobs.values()].some((j) => j.cwd === dir || j.cwd.startsWith(dir + path.sep));

/** 준비한다. 이미 도는 중이면 같이 기다린다. 기다리는 쪽이 모두 취소하면 명령을 끝낸다. */
export function prepare(opts: PrepareOptions, signal: AbortSignal, onProgress: (p: Progress) => void): Promise<Prepared> {
  const cancelled: Prepared = { ok: false, message: "준비를 취소했습니다", output: "" };
  if (signal.aborted) return Promise.resolve(cancelled);
  const key = opts.cwd;
  let job = jobs.get(key);
  if (!job) {
    const abort = new AbortController();
    const fresh: Job = { cwd: opts.cwd, listeners: new Set(), abort, done: undefined as never };
    jobs.set(key, fresh);
    // 구독을 건 뒤에 시작해야 첫 진행 알림이 빠지지 않는다.
    fresh.done = Promise.resolve()
      .then(() => run(opts, abort.signal, (p) => {
        fresh.last = p;
        for (const fn of fresh.listeners) fn(p);
      }))
      .finally(() => {
        if (jobs.get(key) === fresh) jobs.delete(key);
      });
    job = fresh;
  }
  const mine = job;
  mine.listeners.add(onProgress);
  if (mine.last) onProgress(mine.last);
  return new Promise((resolve) => {
    const leave = () => {
      mine.listeners.delete(onProgress);
      resolve(cancelled);
      if (mine.listeners.size) return;
      mine.abort.abort();
      if (jobs.get(key) === mine) jobs.delete(key);
    };
    signal.addEventListener("abort", leave, { once: true });
    void mine.done.then((r) => {
      signal.removeEventListener("abort", leave);
      mine.listeners.delete(onProgress);
      resolve(r);
    });
  });
}
