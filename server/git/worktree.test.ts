import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureWorktree, listBranches, listWorktrees, removeWorktree, renameWorktree, worktreeCwd } from "./worktree";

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
  expect(wt).toEqual({ cwd: path.join(r, path.basename(dir), "k3x9"), branch: "gaon/k3x9", trusted: true });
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

test("가온이 만든 worktree만 목록에 올리고, 커밋 안 한 변경이 있는지 알려 준다", async () => {
  const dir = await repo();
  const r = await root();
  git(dir, "worktree", "add", "-b", "other", path.join(await root(), "outside"));
  const clean = await ensureWorktree(dir, r, "clean1");
  const dirty = await ensureWorktree(dir, r, "dirty1");
  await writeFile(path.join(dirty.cwd, "new.txt"), "x\n");
  expect(await listWorktrees(dir, r)).toEqual([
    { name: "clean1", branch: "gaon/clean1", path: clean.cwd, dirty: false },
    { name: "dirty1", branch: "gaon/dirty1", path: dirty.cwd, dirty: true },
  ]);
});

test("git 저장소가 아니면 목록은 비어 있다", async () => {
  const plain = await realpath(await mkdtemp(path.join(tmpdir(), "wt-plain-")));
  expect(await listWorktrees(plain, await root())).toEqual([]);
});

test("깨끗한 worktree는 폴더만 지우고 가지는 남긴다", async () => {
  const dir = await repo();
  const r = await root();
  const wt = await ensureWorktree(dir, r, "gone1");
  await removeWorktree(dir, r, "gone1");
  await expect(stat(wt.cwd)).rejects.toThrow();
  expect(git(dir, "branch", "--list", "gaon/gone1")).toContain("gaon/gone1");
  expect(await listWorktrees(dir, r)).toEqual([]);
});

test("커밋 안 한 파일이 있으면 지우지 않는다", async () => {
  const dir = await repo();
  const r = await root();
  const wt = await ensureWorktree(dir, r, "keep1");
  await writeFile(path.join(wt.cwd, "work.txt"), "keep\n");
  await expect(removeWorktree(dir, r, "keep1")).rejects.toThrow("커밋하지 않은 변경");
  expect((await stat(path.join(wt.cwd, "work.txt"))).isFile()).toBe(true);
});

test("목록에 없는 이름은 지우지 않는다", async () => {
  const dir = await repo();
  const r = await root();
  for (const bad of ["../up", "nope"]) await expect(removeWorktree(dir, r, bad)).rejects.toThrow("worktree");
});

test("worktreeCwd: 이미 있는 worktree의 작업 폴더(워크스페이스 하위 폴더 포함)를 만들지 않고 찾는다. 없으면 거부", async () => {
  const dir = await repo();
  const r = await root();
  const made = await ensureWorktree(path.join(dir, "app"), r, "look1");
  expect(await worktreeCwd(path.join(dir, "app"), r, "look1")).toBe(made.cwd);
  expect(await worktreeCwd(dir, r, "look1")).toBe(path.join(r, path.basename(dir), "look1"));
  await expect(worktreeCwd(dir, r, "nope")).rejects.toThrow("worktree를 찾을 수 없습니다");
  await expect(stat(path.join(r, path.basename(dir), "nope"))).rejects.toThrow();
});

// origin에 feature/x·only-remote가 있고, 로컬에는 main(체크아웃)과 feature/x가 있는 클론.
async function cloned() {
  const up = await repo();
  git(up, "branch", "feature/x");
  git(up, "branch", "only-remote");
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "wt-clone-")));
  git(dir, "clone", "-q", up, ".");
  git(dir, "branch", "feature/x", "origin/feature/x");
  return dir;
}

test("listBranches: 로컬 가지와 같은 이름 로컬이 없는 원격 가지, 이미 체크아웃된 가지 표시(origin/HEAD 빼고)", async () => {
  const dir = await cloned();
  const list = await listBranches(dir);
  expect(list.map((b) => [b.name, b.remote, b.checkedOut]).sort()).toEqual([
    ["feature/x", false, false],
    ["main", false, true],
    ["origin/only-remote", true, false],
  ]);
});

test("가지를 고르면 그 가지 자체를 worktree로 꺼낸다(원격만 있으면 추적 로컬 가지를 만든다)", async () => {
  const dir = await cloned();
  const r = await root();
  const a = await ensureWorktree(dir, r, "feature-x", "feature/x");
  expect(a.branch).toBe("feature/x");
  expect(git(a.cwd, "branch", "--show-current").trim()).toBe("feature/x");
  const b = await ensureWorktree(dir, r, "only-remote", "origin/only-remote");
  expect(b.branch).toBe("only-remote");
  expect(git(b.cwd, "rev-parse", "--abbrev-ref", "only-remote@{upstream}").trim()).toBe("origin/only-remote");
  expect((await listBranches(dir)).find((x) => x.name === "feature/x")?.checkedOut).toBe(true);
});

test("다시 열면 가지 이름을 짐작하지 않고 그 worktree의 실제 가지를 준다", async () => {
  const dir = await cloned();
  const r = await root();
  await ensureWorktree(dir, r, "feature-x", "feature/x");
  expect((await ensureWorktree(dir, r, "feature-x")).branch).toBe("feature/x");
});

test("없는 가지, -로 시작하는 가지, 이미 체크아웃된 가지는 거부한다", async () => {
  const dir = await cloned();
  const r = await root();
  await expect(ensureWorktree(dir, r, "nope", "nope")).rejects.toThrow("가지");
  await expect(ensureWorktree(dir, r, "dash", "--orphan")).rejects.toThrow("가지");
  await expect(ensureWorktree(dir, r, "main", "main")).rejects.toThrow();
});

test("가지를 꺼낼 때 저장소 안을 가리키는 훅(core.hooksPath)을 돌리지 않는다", async () => {
  const dir = await repo();
  git(dir, "branch", "hooked");
  await mkdir(path.join(dir, "hk"));
  const marker = path.join(dir, "ran");
  await writeFile(path.join(dir, "hk", "post-checkout"), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
  git(dir, "config", "core.hooksPath", path.join(dir, "hk"));
  await ensureWorktree(dir, await root(), "hooked", "hooked");
  expect(await stat(marker).then(() => true, () => false)).toBe(false);
});

test("이미 있는 worktree가 고른 가지와 다른 가지면 거부한다(이름이 겹친 경우)", async () => {
  const dir = await repo();
  git(dir, "branch", "a");
  git(dir, "branch", "b");
  const r = await root();
  await ensureWorktree(dir, r, "same", "a");
  await expect(ensureWorktree(dir, r, "same", "b")).rejects.toThrow("가지");
  expect((await ensureWorktree(dir, r, "same", "a")).branch).toBe("a");
});

test("믿을지는 만들 때 남긴 표시로 정한다: 가온 가지는 trusted, 고른 가지는 나중에 가지를 바꾸거나 HEAD를 떼어도 untrusted", async () => {
  const dir = await repo();
  git(dir, "branch", "theirs");
  const r = await root();
  expect((await ensureWorktree(dir, r, "own2")).trusted).toBe(true);
  expect((await ensureWorktree(dir, r, "own2")).trusted).toBe(true);
  const picked = await ensureWorktree(dir, r, "theirs", "theirs");
  expect(picked.trusted).toBe(false);
  git(picked.cwd, "checkout", "-q", "-b", "gaon/theirs");
  expect((await ensureWorktree(dir, r, "theirs")).trusted).toBe(false);
  git(picked.cwd, "checkout", "-q", "--detach");
  expect((await ensureWorktree(dir, r, "theirs")).trusted).toBe(false);
});

test("표시가 없는 worktree(옛 것·표시를 못 남김)는 믿지 않는다", async () => {
  const dir = await repo();
  const r = await root();
  const wt = await ensureWorktree(dir, r, "old1");
  const { rm } = await import("node:fs/promises");
  await rm(path.join(git(wt.cwd, "rev-parse", "--absolute-git-dir").trim(), "gaon-origin"));
  expect((await ensureWorktree(dir, r, "old1")).trusted).toBe(false);
});

test("가온이 만든 worktree라도 HEAD를 떼거나 다른 가지로 바꾸면 믿지 않는다", async () => {
  const dir = await repo();
  const r = await root();
  const wt = await ensureWorktree(dir, r, "own3");
  git(wt.cwd, "checkout", "-q", "--detach");
  expect((await ensureWorktree(dir, r, "own3")).trusted).toBe(false);
  git(wt.cwd, "checkout", "-q", "gaon/own3");
  expect((await ensureWorktree(dir, r, "own3")).trusted).toBe(true);
});

test("이미 있던 gaon/<이름> 가지로 만든 worktree는 믿지 않고, 꺼낼 때 훅도 돌리지 않는다", async () => {
  const dir = await repo();
  git(dir, "branch", "gaon/pre");
  await mkdir(path.join(dir, "hk"));
  const marker = path.join(dir, "ran");
  await writeFile(path.join(dir, "hk", "post-checkout"), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
  git(dir, "config", "core.hooksPath", path.join(dir, "hk"));
  const r = await root();
  expect((await ensureWorktree(dir, r, "pre")).trusted).toBe(false);
  expect((await ensureWorktree(dir, r, "pre")).trusted).toBe(false);
  expect(await stat(marker).then(() => true, () => false)).toBe(false);
});

test("기준 가지를 고르면 그 가지에서 갈라 내고, 그 내용은 믿지 않으며 원격을 따라가지 않는다", async () => {
  const dir = await repo();
  const r = await root();
  const first = git(dir, "rev-parse", "HEAD").trim();
  git(dir, "branch", "release");
  git(dir, "update-ref", "refs/remotes/origin/release", first);
  await writeFile(path.join(dir, "app", "a.txt"), "2\n");
  git(dir, "commit", "-am", "next");

  for (const [name, base] of [["b1", "release"], ["b2", "origin/release"]] as const) {
    const wt = await ensureWorktree(dir, r, name, undefined, { base });
    expect(wt).toMatchObject({ branch: `gaon/${name}`, trusted: false });
    expect(git(wt.cwd, "rev-parse", "HEAD").trim()).toBe(first);
    expect(() => git(wt.cwd, "rev-parse", "@{upstream}")).toThrow();
    // 다시 열어도 믿지 않는다.
    expect((await ensureWorktree(dir, r, name)).trusted).toBe(false);
  }
  expect((await listWorktrees(dir, r)).map((w) => w.untrusted)).toEqual([true, true]);
});

test("없는 기준 가지나 가지 이름이 아닌 값은 거부한다", async () => {
  const dir = await repo();
  const r = await root();
  for (const base of ["nope", "--force", "HEAD", "main~0"]) await expect(ensureWorktree(dir, r, "bad", undefined, { base })).rejects.toThrow("기준 가지를 찾을 수 없습니다");
  expect(await listWorktrees(dir, r)).toEqual([]);
});

test("화면 이름은 만들 때 정하고 바꿀 수 있으며, 비우면 없어지고 가지는 그대로다", async () => {
  const dir = await repo();
  const r = await root();
  await ensureWorktree(dir, r, "n1", undefined, { label: "  테크에스지\n연동건 " });
  const one = async () => (await listWorktrees(dir, r))[0]!;
  expect(await one()).toMatchObject({ label: "테크에스지 연동건", branch: "gaon/n1" });
  await renameWorktree(dir, r, "n1", "x".repeat(100));
  expect((await one()).label).toBe("x".repeat(60));
  await renameWorktree(dir, r, "n1", "");
  expect((await one()).label).toBeUndefined();
  expect((await one()).branch).toBe("gaon/n1");
  await expect(renameWorktree(dir, r, "nope", "a")).rejects.toThrow("worktree를 찾을 수 없습니다");
});
