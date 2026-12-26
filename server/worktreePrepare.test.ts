// 준비 실행기. 임시 저장소에서만 돈다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { WorktreeSetup } from "../shared/protocol";
import { ensureWorktree } from "./git/worktree";
import { isPrepared, prepare, preparingIn, type PrepareOptions, type Progress } from "./worktreePrepare";

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...args], { cwd: dir, encoding: "utf8" });

let tmp: string, repo: string, outside: string, cwd: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "prep-")));
  [repo, outside] = [path.join(tmp, "repo"), path.join(tmp, "outside")];
  await mkdir(path.join(repo, "conf"), { recursive: true });
  await mkdir(outside);
  git(repo, "init", "-q");
  await writeFile(path.join(repo, ".gitignore"), ".env*\nsecrets/\nconf/key\n*.link\n");
  await writeFile(path.join(repo, "tracked.txt"), "tracked\n");
  await writeFile(path.join(repo, "conf", "keep"), "k\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  await writeFile(path.join(repo, ".env.local"), "TOKEN=1\n");
  await writeFile(path.join(repo, "conf", "key"), "inner\n");
  await writeFile(path.join(outside, "key"), "OUTSIDE\n");
  cwd = (await ensureWorktree(repo, path.join(tmp, "wt"), "one")).cwd;
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const go = (setup: Partial<WorktreeSetup>, more: Partial<PrepareOptions> = {}, signal = new AbortController().signal, onProgress: (p: Progress) => void = () => {}) =>
  prepare({ source: repo, cwd, setup: { command: "", files: [], ...setup }, ...more }, signal, onProgress);
const read = (f: string) => readFile(path.join(cwd, f), "utf8");
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (cond: () => boolean) => {
  for (let i = 0; i < 500 && !cond(); i++) await Bun.sleep(10);
  expect(cond()).toBe(true);
};
const pidIn = async (file: string) => {
  await until(() => existsSync(file) && Bun.file(file).size > 0);
  return Number(await readFile(file, "utf8"));
};

test("git이 무시하는 파일과, 저장소 안의 무시하는 파일을 가리키는 링크는 보통 파일로 복사한다", async () => {
  await mkdir(path.join(repo, "secrets"));
  await writeFile(path.join(repo, "secrets", "real"), "linked\n");
  await symlink(path.join("secrets", "real"), path.join(repo, ".env.linked"));
  expect(await go({ files: [".env.local", ".env.linked", "conf/key"] })).toEqual({ ok: true });
  expect([await read(".env.local"), await read(".env.linked"), await read("conf/key")]).toEqual(["TOKEN=1\n", "linked\n", "inner\n"]);
  expect((await lstat(path.join(cwd, ".env.linked"))).isSymbolicLink()).toBe(false);
  expect(git(cwd, "status", "--porcelain")).toBe("");
});

test.each([
  ["저장소 밖을 가리키는 링크", async () => symlink(path.join(outside, "key"), path.join(repo, ".env.bad")), "저장소 밖"],
  ["저장소 밖으로 나가는 상위 폴더 링크", async () => symlink(outside, path.join(repo, "secrets")), "저장소 밖", "secrets/key"],
  ["깨진 링크", async () => symlink("nowhere", path.join(repo, ".env.bad")), "없거나 링크가 깨졌습니다"],
  ["순환 링크", async () => (await symlink(".env.bad2", path.join(repo, ".env.bad")), symlink(".env.bad", path.join(repo, ".env.bad2"))), "순환"],
  ["추적 파일을 가리키는 링크", async () => symlink("tracked.txt", path.join(repo, ".env.bad")), "무시하는 파일만"],
  ["추적 파일", async () => {}, "무시하는 파일만", "tracked.txt"],
  ["무시하지 않는 새 파일", async () => writeFile(path.join(repo, "new.txt"), "n"), "무시하는 파일만", "new.txt"],
  [".git 안을 가리키는 링크", async () => symlink(path.join(".git", "config"), path.join(repo, ".env.bad")), ".git 안"],
  ["폴더", async () => mkdir(path.join(repo, ".env.bad")), "보통 파일만"],
] as [string, () => Promise<unknown>, string, string?][])("%s는 거부하고 명령도 돌리지 않는다", async (_, make, reason, file = ".env.bad") => {
  await make();
  const got = await go({ files: [file], command: "touch ran" });
  expect(got).toMatchObject({ ok: false, message: expect.stringContaining(reason) });
  expect(existsSync(path.join(cwd, "ran"))).toBe(false);
  if (file !== "tracked.txt") expect(existsSync(path.join(cwd, file))).toBe(false);
  expect(await isPrepared(repo, cwd, { command: "touch ran", files: [file] })).toBe(false);
});

test("대상 쪽 경로에 링크 폴더가 있으면 밖에 쓰지 않는다", async () => {
  await rm(path.join(cwd, "conf"), { recursive: true });
  await symlink(outside, path.join(cwd, "conf"));
  await rm(path.join(outside, "key"));
  expect(await go({ files: ["conf/key"] })).toMatchObject({ ok: false, message: expect.stringContaining("링크 폴더") });
  expect(existsSync(path.join(outside, "key"))).toBe(false);
});

test("대상이 링크면 따라가 쓰지 않는다", async () => {
  await symlink(path.join(outside, "key"), path.join(cwd, ".env.local"));
  expect(await go({ files: [".env.local"] })).toMatchObject({ ok: false });
  expect(await readFile(path.join(outside, "key"), "utf8")).toBe("OUTSIDE\n");
});

test("worktree의 가지에서 무시하지 않는 자리에는 복사하지 않는다", async () => {
  await writeFile(path.join(cwd, ".gitignore"), "");
  expect(await go({ files: [".env.local"] })).toMatchObject({ ok: false, message: expect.stringContaining("worktree에서는 git이 무시하지 않는") });
  expect(existsSync(path.join(cwd, ".env.local"))).toBe(false);
});

test.each([
  ["원본이 밖을 가리키는 링크로", ".env.local", async () => (await rm(path.join(repo, ".env.local")), symlink(path.join(outside, "key"), path.join(repo, ".env.local")))],
  ["상위 폴더가 밖을 가리키는 링크로", "conf/key", async () => (await rename(path.join(repo, "conf"), path.join(tmp, "moved")), symlink(outside, path.join(repo, "conf")))],
  ["원본이 다른 파일로", ".env.local", async () => (await writeFile(path.join(repo, ".env.tmp"), "x"), await rename(path.join(repo, ".env.tmp"), path.join(repo, ".env.local")), true)],
] as [string, string, () => Promise<unknown>][])("확인한 뒤 %s 바뀌면 복사하지 않는다", async (_, file, change) => {
  const got = await go({ files: [file] }, { afterCheck: async () => void (await change()) });
  expect(got).toMatchObject({ ok: false, message: expect.stringContaining("바뀌어") });
  expect(existsSync(path.join(cwd, file))).toBe(false);
});

test("다시 복사할 때 worktree에서 고친 파일은 남기고, 가온이 복사한 그대로면 새 내용으로 바꾼다", async () => {
  await go({ files: [".env.local", "conf/key"] });
  await writeFile(path.join(cwd, ".env.local"), "mine\n");
  await writeFile(path.join(repo, ".env.local"), "TOKEN=2\n");
  await writeFile(path.join(repo, "conf", "key"), "new\n");
  expect(await go({ files: [".env.local", "conf/key"], command: "true" })).toEqual({ ok: true });
  expect([await read(".env.local"), await read("conf/key")]).toEqual(["mine\n", "new\n"]);
});

test("명령이 실패하면 출력과 종료 코드가 보이고, 남긴 자식을 끝내며, 성공 표시가 없어 다시 돈다", async () => {
  const pid = path.join(tmp, "pid");
  const setup = { command: `echo 설치 실패 이유; sleep 30 & echo $! > '${pid}'; test -e '${tmp}/fixed' || exit 7` };
  const got = await go(setup);
  expect(got).toEqual({ ok: false, message: "준비 명령이 실패했습니다(종료 코드 7)", output: "설치 실패 이유" });
  const child = await pidIn(pid);
  await until(() => !alive(child));
  expect(await isPrepared(repo, cwd, { files: [], ...setup })).toBe(false);
  await writeFile(path.join(tmp, "fixed"), "");
  expect(await go(setup)).toEqual({ ok: true });
  expect(await isPrepared(repo, cwd, { files: [], ...setup })).toBe(true);
});

test("시간이 지나면 자식까지 끝내고 이유를 알리며 성공 표시를 남기지 않는다", async () => {
  const pid = path.join(tmp, "pid");
  const setup = { command: `sleep 30 & echo $! > '${pid}'; wait` };
  const got = await go(setup, { timeoutMs: 1000 });
  expect(got).toMatchObject({ ok: false, message: "준비 명령이 1초 안에 끝나지 않아 멈췄습니다", output: expect.stringContaining("시간 초과") });
  const child = await pidIn(pid);
  await until(() => !alive(child));
  expect(await isPrepared(repo, cwd, { files: [], ...setup })).toBe(false);
});

test("성공한 준비는 다시 돌지 않고, 설정이 바뀌면 다시 돈다", async () => {
  const count = path.join(tmp, "count");
  const setup = { command: `echo x >> '${count}'` };
  await go(setup);
  await go(setup);
  expect(await readFile(count, "utf8")).toBe("x\n");
  await go({ command: `${setup.command}; true` });
  expect(await readFile(count, "utf8")).toBe("x\nx\n");
});

test("동시에 두 번 열어도 한 번만 돌고, 둘 다 진행과 결과를 받는다. 모두 취소해야 명령이 끝난다", async () => {
  const count = path.join(tmp, "count");
  const pid = path.join(tmp, "pid");
  const setup = { command: `echo x >> '${count}'; echo 시작; echo $$ > '${pid}'; while [ ! -e '${tmp}/go' ]; do sleep 0.05; done` };
  const seen: string[][] = [[], []];
  const aborts = [new AbortController(), new AbortController()];
  const runs = aborts.map((a, i) => go(setup, {}, a.signal, (p) => seen[i]!.push(p.output)));
  const child = await pidIn(pid);
  expect(preparingIn(path.join(tmp, "wt"))).toBe(true);
  await until(() => seen.every((s) => s.some((o) => o.includes("시작"))));
  aborts[0]!.abort();
  expect(await runs[0]).toMatchObject({ ok: false, message: "준비를 취소했습니다" });
  expect(alive(child)).toBe(true);
  await writeFile(path.join(tmp, "go"), "");
  expect(await runs[1]).toEqual({ ok: true });
  expect(await readFile(count, "utf8")).toBe("x\n");
  expect(preparingIn(path.join(tmp, "wt"))).toBe(false);
});

test("기다리는 쪽이 모두 취소하면 명령을 끝내고 성공 표시를 남기지 않는다", async () => {
  const pid = path.join(tmp, "pid");
  const setup = { command: `echo $$ > '${pid}'; sleep 30` };
  const abort = new AbortController();
  const run = go(setup, {}, abort.signal);
  const child = await pidIn(pid);
  abort.abort();
  await run;
  await until(() => !alive(child));
  expect(await isPrepared(repo, cwd, { files: [], ...setup })).toBe(false);
});

test("worktree를 동시에 두 번 만들어도 둘 다 성공한다", async () => {
  const both = await Promise.all([1, 2].map(() => ensureWorktree(repo, path.join(tmp, "wt"), "two")));
  expect(both[0]!.cwd).toBe(both[1]!.cwd);
});

test("승인한 커밋과 다르면 복사하지 않고, 복사하는 사이 바뀌면 명령을 돌리지 않는다", async () => {
  const commit = git(cwd, "rev-parse", "HEAD").trim();
  const setup = { files: [".env.local"], command: "touch ran" };
  expect(await go(setup, { commit: "0".repeat(40) })).toMatchObject({ ok: false, message: expect.stringContaining("커밋이 바뀌어") });
  expect([existsSync(path.join(cwd, ".env.local")), existsSync(path.join(cwd, "ran"))]).toEqual([false, false]);
  const got = await go(setup, { commit, afterCheck: async () => void git(cwd, "commit", "-q", "--allow-empty", "-m", "moved") });
  expect(got).toMatchObject({ ok: false, message: expect.stringContaining("커밋이 바뀌어") });
  expect(existsSync(path.join(cwd, "ran"))).toBe(false);
});
