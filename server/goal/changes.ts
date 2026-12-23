import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** 비서에게 보일 작업 폴더의 변경. `git diff --stat`만으로는 새 파일과 스테이지한 파일이 빠진다. */
export async function changeSummary(cwd: string): Promise<string> {
  const git = (...args: string[]) => run("git", ["-C", cwd, ...args]).then((r) => r.stdout.trimEnd(), () => "");
  const [status, stat] = await Promise.all([git("status", "--short"), git("diff", "HEAD", "--stat")]);
  return [status, stat].filter(Boolean).join("\n").slice(0, 4000);
}
