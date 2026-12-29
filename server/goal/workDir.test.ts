import { afterAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { worktreeOf } from "./workDir";

const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "workdir-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
const repo = path.join(tmp, "repo");
const other = path.join(tmp, "other");
const tree = path.join(tmp, "한글 tree");
for (const dir of [repo, other]) {
  mkdirSync(dir);
  git(dir, "init", "-q");
  git(dir, "commit", "-q", "--allow-empty", "-m", "i");
}
git(repo, "worktree", "add", "-q", tree, "-b", "work");
mkdirSync(path.join(tree, "sub"));

test("같은 저장소의 worktree만 받는다", async () => {
  expect(await worktreeOf(repo, tree)).toBe(tree);
  expect(await worktreeOf(tree, repo)).toBe(repo);
  for (const dir of [other, path.join(tree, "sub"), path.join(tmp, "없음"), "../한글 tree", ""]) expect(await worktreeOf(repo, dir)).toBeUndefined();
});
