import { spawn } from "node:child_process";

export interface CheckResult {
  ok: boolean;
  /** stdout·stderr를 합친 끝부분. */
  output: string;
  /** 아래 둘은 준비 명령(extra를 준 호출)에만 담는다. */
  code?: number | null;
  timedOut?: boolean;
}

const MAX_OUTPUT = 4000;

/** 목표의 완료 검사 명령(사용자가 시작할 때 적은 것). PATH는 서버가 시작할 때 로그인 셸에서 받아 둔 것을 쓴다. */
export function runCheck(cwd: string, command: string, shell = "/bin/sh", timeoutMs = 600_000, signal?: AbortSignal, extra?: { onOutput: (tail: string) => void }): Promise<CheckResult> {
  return new Promise((resolve) => {
    let output = "";
    let timedOut = false;
    // 시간이 넘으면 셸이 띄운 자식까지 끝내야 해서 프로세스 그룹을 따로 만든다.
    const child = spawn(shell, ["-c", command], { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-MAX_OUTPUT);
      extra?.onOutput(output);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const kill = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // 그사이 끝났다.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    signal?.addEventListener("abort", kill, { once: true });
    if (signal?.aborted) kill();
    // 준비 명령은 끝나면 뒤에 남긴 자식도 끝낸다. 그룹을 벗어난 자식이 출력을 붙들고 있어도 기다리지 않는다.
    if (extra)
      child.on("exit", () => {
        kill();
        setTimeout(() => {
          child.stdout.destroy();
          child.stderr.destroy();
        }, 1000).unref();
      });
    const end = (ok: boolean, note = "", code?: number | null) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", kill);
      resolve({ ok, output: (output + note).slice(-MAX_OUTPUT).trim(), ...(extra && { code, timedOut }) });
    };
    child.on("error", (e) => end(false, e.message));
    child.on("close", (code) => end(code === 0 && !timedOut, timedOut ? "\n(시간 초과)" : "", code));
  });
}
