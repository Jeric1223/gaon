// PR·CI 테스트가 함께 쓰는 임시 저장소(로컬 bare 원격)와 가짜 gh. 실제 GitHub에는 닿지 않는다.
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { GhRun } from "./gh";

export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

export async function commit(dir: string, name: string): Promise<void> {
  await writeFile(path.join(dir, name), `${name} 내용\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-m", `${name} 추가`);
}

/** main을 올려 둔 원격과, 커밋 하나를 올린 feat 가지의 작업 저장소. */
export async function featureRepo() {
  const tmp = await realpath(await mkdtemp(path.join(tmpdir(), "pr-")));
  const bare = path.join(tmp, "origin.git");
  const work = path.join(tmp, "work");
  git(tmp, "init", "--bare", "-b", "main", bare);
  git(tmp, "init", "-b", "main", work);
  await commit(work, "base");
  git(work, "remote", "add", "origin", bare);
  git(work, "push", "-q", "-u", "origin", "main");
  git(work, "switch", "-q", "-c", "feat");
  await commit(work, "login");
  git(work, "push", "-q", "-u", "origin", "feat");
  return { tmp, bare, work };
}

export const URL = "https://github.com/a/b/pull/7";
export type Call = { args: string[]; input?: string };

/** reply가 문자열을 돌려주면 그것이 출력, Error면 실패. */
export function fakeGh(reply: (args: string[]) => string | Error | undefined = () => undefined) {
  const calls: Call[] = [];
  const gh: GhRun = async (args, _cwd, input) => {
    calls.push({ args, ...(input !== undefined && { input }) });
    const r = reply(args);
    if (r instanceof Error) throw r;
    if (r !== undefined) return r;
    if (args[0] === "repo") return JSON.stringify({ defaultBranchRef: { name: "main" } });
    if (args[0] === "pr" && args[1] === "create") return `Creating pull request\n${URL}\n`;
    throw new Error("no pull requests found");
  };
  return { gh, calls, creates: () => calls.filter((c) => c.args[0] === "pr" && c.args[1] === "create") };
}
