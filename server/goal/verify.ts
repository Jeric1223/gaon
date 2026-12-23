import { spawn } from "node:child_process";

export interface CheckResult {
  ok: boolean;
  /** stdout·stderr를 합친 끝부분. */
  output: string;
}

const MAX_OUTPUT = 4000;

/** 목표의 완료 검사 명령(사용자가 시작할 때 적은 것). PATH는 서버가 시작할 때 로그인 셸에서 받아 둔 것을 쓴다. */
export function runCheck(cwd: string, command: string, shell = "/bin/sh", timeoutMs = 600_000, signal?: AbortSignal): Promise<CheckResult> {
  return new Promise((resolve) => {
    let output = "";
    let timedOut = false;
    // 시간이 넘으면 셸이 띄운 자식까지 끝내야 해서 프로세스 그룹을 따로 만든다.
    const child = spawn(shell, ["-c", command], { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const keep = (chunk: Buffer) => (output = (output + chunk.toString()).slice(-MAX_OUTPUT));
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
    const end = (ok: boolean, extra = "") => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", kill);
      resolve({ ok, output: (output + extra).slice(-MAX_OUTPUT).trim() });
    };
    child.on("error", (e) => end(false, e.message));
    child.on("close", (code) => end(code === 0 && !timedOut, timedOut ? "\n(시간 초과)" : ""));
  });
}
