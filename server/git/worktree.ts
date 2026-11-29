import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { exec } from "./status";

// 웹소켓으로 받은 이름을 경로와 가지 이름에 그대로 쓰므로 영소문자·숫자·하이픈만 받는다.
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
// 큰 저장소는 체크아웃이 몇 초 넘게 걸린다.
const ADD_TIMEOUT = 120_000;

const exists = (p: string) => stat(p).then(() => true, () => false);

/**
 * 채팅 하나가 쓸 worktree를 <root>/<저장소 이름>/<name>에 만들고(가지 gaon/<name>), 그 안에서 워크스페이스에 해당하는 폴더를 돌려준다.
 * 이미 있으면 그대로 쓴다. 지우는 일은 하지 않는다(채팅을 닫아도 작업한 가지는 남는다).
 */
export async function ensureWorktree(dir: string, root: string, name: string): Promise<{ cwd: string; branch: string }> {
  if (!NAME.test(name)) throw new Error(`worktree 이름으로 쓸 수 없습니다: ${name}`);
  const top = (await exec(dir, ["rev-parse", "--show-toplevel"]).catch(() => "")).trim();
  if (!top) throw new Error(`git 저장소가 아니라 worktree를 만들 수 없습니다: ${dir}`);
  const branch = `gaon/${name}`;
  const wt = path.join(root, path.basename(top), name);
  // git은 실경로를 돌려주므로 워크스페이스 경로도 실경로로 맞춰야 하위 폴더를 바르게 계산한다(macOS /var → /private/var).
  const cwd = path.join(wt, path.relative(top, await realpath(dir)));
  if (await exists(wt)) return { cwd, branch };
  // 폴더를 손으로 지웠으면 git에 남은 기록부터 정리해야 같은 경로에 다시 만들 수 있다.
  await exec(top, ["worktree", "prune"]);
  const hasBranch = await exec(top, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).then(() => true, () => false);
  await exec(top, hasBranch ? ["worktree", "add", wt, branch] : ["worktree", "add", "-b", branch, wt, "HEAD"], {}, ADD_TIMEOUT);
  return { cwd, branch };
}
