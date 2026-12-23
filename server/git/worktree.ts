import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { exec } from "./status";

// 웹소켓으로 받은 이름을 경로와 가지 이름에 그대로 쓰므로 영소문자·숫자·하이픈만 받는다.
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const isWorktreeName = (name: string) => NAME.test(name);
// 큰 저장소는 체크아웃이 몇 초 넘게 걸린다.
const ADD_TIMEOUT = 120_000;

const exists = (p: string) => stat(p).then(() => true, () => false);

/**
 * 채팅 하나가 쓸 worktree를 <root>/<저장소 이름>/<name>에 만들고(가지 gaon/<name>), 그 안에서 워크스페이스에 해당하는 폴더를 돌려준다.
 * 이미 있으면 그대로 쓴다. 채팅을 닫아도 지우지 않는다(지우는 것은 removeWorktree).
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

export interface Worktree {
  name: string;
  branch: string;
  path: string;
  /** 커밋하지 않은 변경(새 파일 포함)이 있다. */
  dirty: boolean;
}

/** 이 저장소의 worktree 중 가온이 <root>/<저장소 이름>/ 아래에 만든 것. */
export async function listWorktrees(dir: string, root: string): Promise<Worktree[]> {
  const top = (await exec(dir, ["rev-parse", "--show-toplevel"]).catch(() => "")).trim();
  if (!top) return [];
  const base = path.join(await realpath(root).catch(() => root), path.basename(top));
  const blocks = (await exec(top, ["worktree", "list", "--porcelain"])).split("\n\n");
  const found: Worktree[] = [];
  for (const block of blocks) {
    const wt = /^worktree (.+)$/m.exec(block)?.[1];
    if (!wt || path.dirname(wt) !== base || !NAME.test(path.basename(wt)) || !(await exists(wt))) continue;
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? "";
    // 상태를 읽지 못하면 지우지 않는 쪽으로 본다.
    const dirty = await exec(wt, ["status", "--porcelain"]).then((out) => out.trim() !== "", () => true);
    found.push({ name: path.basename(wt), branch, path: wt, dirty });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

/** worktree 폴더를 지운다. 가지는 남긴다. 커밋하지 않은 변경이 있으면 지우지 않는다(--force를 쓰지 않는다). */
export async function removeWorktree(dir: string, root: string, name: string): Promise<void> {
  const wt = (await listWorktrees(dir, root)).find((w) => w.name === name);
  if (!wt) throw new Error(`worktree를 찾을 수 없습니다: ${name}`);
  if (wt.dirty) throw new Error(`커밋하지 않은 변경이 있어 지우지 않았습니다: ${wt.branch}`);
  await exec(dir, ["worktree", "remove", wt.path], {}, ADD_TIMEOUT);
}

/** 이미 있는 가온 worktree에서 워크스페이스(dir)에 해당하는 작업 폴더. 만들지 않는다. 없으면 throw. */
export async function worktreeCwd(dir: string, root: string, name: string): Promise<string> {
  const wt = (await listWorktrees(dir, root)).find((x) => x.name === name);
  if (!wt) throw new Error(`worktree를 찾을 수 없습니다: ${name}`);
  const top = (await exec(dir, ["rev-parse", "--show-toplevel"])).trim();
  return path.join(wt.path, path.relative(top, await realpath(dir)));
}
