// PR 만들기·CI 로그에 쓰는 gh 실행. 테스트는 GhRun 자리에 가짜를 넣는다.
import { spawn } from "node:child_process";
import { NO_REMOTE, redact } from "./ship";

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

const MISSING = "gh가 설치돼 있지 않습니다. brew install gh 로 설치하고 gh auth login 으로 로그인하세요";
const LOGGED_OUT = "gh에 로그인돼 있지 않습니다. 터미널에서 gh auth login 을 실행하세요";
const NOT_GITHUB = "원격이 gh가 아는 GitHub 주소가 아닙니다. git remote -v로 확인하고, GitHub Enterprise라면 gh auth login --hostname <호스트> 로 로그인하세요";
/** 이 오류 글에도 "gh auth login"이 들어 있어 로그인보다 먼저 본다. */
const UNKNOWN_HOST = /none of the git remotes/i;

/** gh가 없거나 로그인 전이면 할 일, 아니면 없음. */
export function ghGuide(e: unknown): string | undefined {
  const err = e as Error & { code?: string };
  if (err.code === "ENOENT") return MISSING;
  if (UNKNOWN_HOST.test(err.message)) return undefined;
  return /gh auth login|not logged in|authentication|HTTP 401/i.test(err.message) ? LOGGED_OUT : undefined;
}

/** gh의 실패를 할 일로. 모르는 것은 토큰·secrets를 가린 뒤 끝부분을 그대로. */
export function ghError(e: unknown, secrets: string[] = []): string {
  const { message } = e as Error;
  if (/no git remotes found/i.test(message)) return NO_REMOTE;
  if (UNKNOWN_HOST.test(message)) return NOT_GITHUB;
  return ghGuide(e) ?? redact(message, secrets).slice(-2000);
}
