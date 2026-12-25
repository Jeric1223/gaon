// PR 만들기·CI 로그에 쓰는 gh 실행. 테스트는 GhRun 자리에 가짜를 넣는다.
import { spawn } from "node:child_process";

export type GhRun = (args: string[], cwd: string, input?: string) => Promise<string>;

/** 긴 로그는 끝부분만 쓰므로 그만큼만 쥔다. */
const KEEP = 2 * 1024 * 1024;

export const ghExec =
  (timeout = 60_000): GhRun =>
  (args, cwd, input) =>
    new Promise((resolve, reject) => {
      const env = { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_PAGER: "cat", NO_COLOR: "1", GIT_TERMINAL_PROMPT: "0" };
      const child = spawn("gh", args, { cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout.setEncoding("utf8").on("data", (d: string) => (out = (out + d).slice(-KEEP)));
      child.stderr.setEncoding("utf8").on("data", (d: string) => (err = (err + d).slice(-4000)));
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        try {
          process.kill(-child.pid!, "SIGKILL");
        } catch {
          // 이미 끝났다.
        }
      }, timeout);
      child.on("error", (e) => (clearTimeout(timer), reject(e)));
      child.on("close", (code) => {
        clearTimeout(timer);
        if (late) reject(new Error("gh가 시간 초과로 중단됐습니다"));
        else if (code === 0) resolve(out);
        else reject(new Error(err.trim() || out.trim() || `gh 실패(종료 ${code})`));
      });
      // 읽지 않고 끝나는 경우의 EPIPE는 종료 코드로 알게 된다.
      child.stdin.on("error", () => {});
      child.stdin.end(input ?? "");
    });

/** gh의 실패를 할 일로. 모르는 것은 그대로. */
export function ghError(e: unknown): string {
  const err = e as Error & { code?: string };
  if (err.code === "ENOENT") return "gh가 설치돼 있지 않습니다. brew install gh 로 설치하고 gh auth login 으로 로그인하세요";
  if (/gh auth login|not logged in|authentication|HTTP 401/i.test(err.message)) return "gh에 로그인돼 있지 않습니다. 터미널에서 gh auth login 을 실행하세요";
  return err.message.slice(-2000);
}
