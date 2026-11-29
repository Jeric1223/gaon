import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gitCommit, gitStage, stagedSummary } from "./commit";
import { gitStatus } from "./status";

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...args], { cwd: dir, encoding: "utf8" });

async function repo(commit = true) {
  const dir = await mkdtemp(path.join(tmpdir(), "gitc-"));
  git(dir, "init");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "user.email", "t@t");
  await writeFile(path.join(dir, "a.txt"), "1\n");
  if (commit) {
    git(dir, "add", ".");
    git(dir, "commit", "-m", "init");
  }
  return dir;
}

const xy = async (dir: string, file: string) => (await gitStatus(dir))!.files.find((f) => f.path === file)?.xy;

test("gitStage: 올리고 내린다(첫 커밋 전에도)", async () => {
  for (const committed of [true, false]) {
    const dir = await repo(committed);
    await writeFile(path.join(dir, "b.txt"), "new\n");
    await gitStage(dir, ["b.txt"], true);
    expect(await xy(dir, "b.txt")).toBe("A ");
    await gitStage(dir, ["b.txt"], false);
    expect(await xy(dir, "b.txt")).toBe("??");
  }
});

test("gitStage: 저장소 밖 경로와 패턴 문자는 거절하거나 글자 그대로 본다", async () => {
  const dir = await repo();
  await expect(gitStage(dir, ["../x"], true)).rejects.toThrow("저장소 밖 경로입니다");
  await expect(gitStage(dir, ["/etc/passwd"], true)).rejects.toThrow("저장소 밖 경로입니다");
  await writeFile(path.join(dir, "b.txt"), "new\n");
  // "*"를 패턴으로 풀면 b.txt가 올라간다.
  await gitStage(dir, ["*"], true).catch(() => {});
  expect(await xy(dir, "b.txt")).toBe("??");
});

test("gitCommit: 올린 것만 커밋하고, 메시지가 비면 거절한다", async () => {
  const dir = await repo();
  await writeFile(path.join(dir, "a.txt"), "2\n");
  await writeFile(path.join(dir, "b.txt"), "new\n");
  await gitStage(dir, ["b.txt"], true);
  await expect(gitCommit(dir, "  ")).rejects.toThrow("커밋 메시지가 비었습니다");
  await gitCommit(dir, "feat: b 추가\n\n본문");
  expect(git(dir, "log", "-1", "--format=%B").trim()).toBe("feat: b 추가\n\n본문");
  expect(await xy(dir, "a.txt")).toBe(" M");
  expect(await xy(dir, "b.txt")).toBeUndefined();
});

test("gitCommit: 실패하면 git이 말한 이유를 돌려준다", async () => {
  const dir = await repo();
  await expect(gitCommit(dir, "빈 커밋")).rejects.toThrow(/nothing (added )?to commit|no changes added/);
});

test("stagedSummary: 올린 변경의 diff와 최근 커밋 제목을 준다", async () => {
  const dir = await repo();
  await writeFile(path.join(dir, "a.txt"), "changed\n");
  await writeFile(path.join(dir, "b.txt"), "not staged\n");
  await gitStage(dir, ["a.txt"], true);
  const s = await stagedSummary(dir);
  expect(s.diff).toContain("+changed");
  expect(s.diff).not.toContain("not staged");
  expect(s.recent).toEqual(["init"]);
});
