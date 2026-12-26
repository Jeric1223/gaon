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

// macOS는 거둬지지 않은(좀비) 프로세스만 남은 그룹에 EPERM을 준다. ESRCH만 다 없어진 것이다.
const alive = (pgid: number) => {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ESRCH";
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

/** 그룹이 거둬질 때까지 기다린다. 상한(2초) 안에 없어지지 않으면 false. */
async function gone(pgid: number): Promise<boolean> {
  for (let i = 0; i < 200 && alive(pgid); i++) await sleep(10);
  return !alive(pgid);
}

async function stopGroup(pgid: number): Promise<boolean> {
  signal(pgid, "SIGTERM");
  if (await gone(pgid)) return true;
  signal(pgid, "SIGKILL");
  return gone(pgid);
}

/** 직접 띄운 자식의 종료가 알려질 때까지 기다린다(상한 2초). */
function exited(child: ChildProcess): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer);
      child.removeListener("exit", onExit);
      resolve(ok);
    };
    const onExit = () => done(true);
    const timer = setTimeout(() => done(false), 2000);
    child.once("exit", onExit);
  });
}

export async function withRun<T>(opts: { timeoutMs: number; prefix?: string }, fn: (run: Run) => Promise<T>): Promise<T> {
  // /tmp를 쓰는 이유: Chrome이 TMPDIR 아래 만드는 소켓은 경로가 길면 열리지 않는다.
  const dir = await mkdtemp(opts.prefix ?? "/tmp/gaon-smoke-");
  const children: ChildProcess[] = [];
  const deferred: Array<() => unknown> = [];
  let closed = false;
  const run: Run = {
    dir,
    spawn(command, args, o = {}) {
      if (closed) throw new Error("정리 중에는 프로세스를 띄우지 않습니다");
      const child = spawn(command, args, { ...o, detached: true, stdio: ["ignore", "pipe", "pipe"] });
      child.on("error", () => {});
      if (child.pid) children.push(child);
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
  let failure: unknown;
  try {
    return await Promise.race([fn(run), aborted]);
  } catch (e) {
    failure = e;
    throw e;
  } finally {
    closed = true;
    clearTimeout(timer);
    for (const f of deferred.reverse()) await Promise.resolve().then(f).catch(() => {});
    const left = (await Promise.all(children.map(async (c) => ((await stopGroup(c.pid!)) && (await exited(c)) ? undefined : c.pid)))).filter((pid) => pid !== undefined);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    // 남은 것이 있으면 통과로 치지 않는다.
    if (left.length) {
      const before = failure instanceof Error ? ` (원래 오류: ${failure.message})` : "";
      throw new Error(`뒷정리 실패: 프로세스 그룹 ${left.join(", ")}이(가) 남았습니다${before}`, { cause: failure });
    }
  }
}
