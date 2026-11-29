import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureWorktree } from "./worktree";

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...args], { cwd: dir, encoding: "utf8" });

async function repo() {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "wt-repo-")));
  git(dir, "init");
  await mkdir(path.join(dir, "app"));
  await writeFile(path.join(dir, "app", "a.txt"), "1\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "init");
  return dir;
}
const root = async () => realpath(await mkdtemp(path.join(tmpdir(), "wt-root-")));

test("새 가지 gaon/<이름>으로 <root>/<저장소>/<이름>에 worktree를 만든다", async () => {
  const dir = await repo();
  const r = await root();
  const wt = await ensureWorktree(dir, r, "k3x9");
  expect(wt).toEqual({ cwd: path.join(r, path.basename(dir), "k3x9"), branch: "gaon/k3x9" });
  expect(git(wt.cwd, "branch", "--show-current").trim()).toBe("gaon/k3x9");
  expect((await stat(path.join(wt.cwd, "app", "a.txt"))).isFile()).toBe(true);
});

test("워크스페이스가 저장소의 하위 폴더면 worktree 안의 같은 하위 폴더를 cwd로 준다", async () => {
  const dir = await repo();
  const r = await root();
  const wt = await ensureWorktree(path.join(dir, "app"), r, "sub1");
  expect(wt.cwd).toBe(path.join(r, path.basename(dir), "sub1", "app"));
});

test("심볼릭 링크 경로로 연 워크스페이스도 worktree 루트를 cwd로 준다(macOS /var → /private/var)", async () => {
  const dir = await repo();
  const r = await root();
  const link = path.join(await root(), "link");
  await symlink(dir, link);
  const wt = await ensureWorktree(link, r, "lnk1");
  expect(wt.cwd).toBe(path.join(r, path.basename(dir), "lnk1"));
});

test("이미 만든 worktree면 다시 만들지 않고 그대로 쓴다(재연결·이어 열기)", async () => {
  const dir = await repo();
  const r = await root();
  const first = await ensureWorktree(dir, r, "again");
  await writeFile(path.join(first.cwd, "work.txt"), "keep\n");
  const second = await ensureWorktree(dir, r, "again");
  expect(second).toEqual(first);
  expect((await stat(path.join(second.cwd, "work.txt"))).isFile()).toBe(true);
});

test("git 저장소가 아니면 거부한다", async () => {
  const plain = await realpath(await mkdtemp(path.join(tmpdir(), "wt-plain-")));
  await expect(ensureWorktree(plain, await root(), "x1")).rejects.toThrow("git 저장소");
});

test("경로·가지 이름으로 쓸 수 없는 이름은 거부한다", async () => {
  const dir = await repo();
  const r = await root();
  for (const bad of ["../up", "a/b", "", "-rf", "A B"]) {
    await expect(ensureWorktree(dir, r, bad)).rejects.toThrow("worktree 이름");
  }
});
