// 목표가 다른 worktree에서 작업했을 때 완료 검사와 변경 요약을 볼 폴더.
import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const real = (p: string) => realpath(p).catch(() => undefined);

/** dir이 cwd와 같은 저장소의 worktree 맨 위 폴더면 그 실제 경로. 비서가 알려 준 값은 검사 명령이 돌 곳이라 git의 목록에 있는 것만 받는다. */
export async function worktreeOf(cwd: string, dir: string): Promise<string | undefined> {
  const target = path.isAbsolute(dir) ? await real(dir) : undefined;
  if (!target) return;
  const list = await run("git", ["-C", cwd, "worktree", "list", "--porcelain"]).then((r) => r.stdout, () => "");
  for (const line of list.split("\n")) if (line.startsWith("worktree ") && (await real(line.slice(9))) === target) return target;
}
