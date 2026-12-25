// 앱을 띄워 보는 점검의 뒷정리. 성공·실패·시간 초과·Ctrl+C 어느 쪽이든 여기서 띄운 프로세스와 임시 폴더만 지운다.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";

export interface Run {
  /** 이번 실행만 쓰는 임시 폴더. */
  dir: string;
  /** 자기 프로세스 그룹으로 띄운다. 끝날 때 그룹째 끝내므로 손자 프로세스도 남지 않는다. */
  spawn(command: string, args: string[], opts?: { env?: NodeJS.ProcessEnv; cwd?: string }): ChildProcess;
  /** 끝날 때 등록한 순서의 반대로 부른다. */
  defer(fn: () => unknown): void;
}

const alive = (pgid: number) => {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
};
const signal = (pgid: number, sig: NodeJS.Signals) => {
  try {
    process.kill(-pgid, sig);
  } catch {
    // 이미 끝났다.
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function stopGroup(pgid: number): Promise<void> {
  signal(pgid, "SIGTERM");
  for (let i = 0; i < 40 && alive(pgid); i++) await sleep(50);
  signal(pgid, "SIGKILL");
  for (let i = 0; i < 40 && alive(pgid); i++) await sleep(50);
}

export async function withRun<T>(opts: { timeoutMs: number; prefix?: string }, fn: (run: Run) => Promise<T>): Promise<T> {
  // /tmp를 쓰는 이유: Chrome이 TMPDIR 아래 만드는 소켓은 경로가 길면 열리지 않는다.
  const dir = await mkdtemp(opts.prefix ?? "/tmp/gaon-smoke-");
  const groups: number[] = [];
  const deferred: Array<() => unknown> = [];
  let closed = false;
  const run: Run = {
    dir,
    spawn(command, args, o = {}) {
      if (closed) throw new Error("정리 중에는 프로세스를 띄우지 않습니다");
      const child = spawn(command, args, { ...o, detached: true, stdio: ["ignore", "pipe", "pipe"] });
      child.on("error", () => {});
      if (child.pid) groups.push(child.pid);
      return child;
    },
    defer: (f) => void deferred.push(f),
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (e: Error) => void = () => {};
  const aborted = new Promise<never>((_, reject) => (abort = reject));
  timer = setTimeout(() => abort(new Error(`시간 초과: ${opts.timeoutMs}ms 안에 끝나지 않았습니다`)), opts.timeoutMs);
  const onSignal = (s: NodeJS.Signals) => abort(new Error(`${s}로 중단했습니다`));
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    return await Promise.race([fn(run), aborted]);
  } finally {
    closed = true;
    clearTimeout(timer);
    for (const f of deferred.reverse()) await Promise.resolve().then(f).catch(() => {});
    await Promise.all(groups.map(stopGroup));
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
}
