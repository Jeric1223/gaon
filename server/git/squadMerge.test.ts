// 분업 비교·합치기. 임시 저장소에서 실제 git으로만 돈다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SquadSeen } from "../../shared/protocol";
import { compareSquadTask, mergeSquadTask, type Target } from "./squadMerge";
import { ensureWorktree } from "./worktree";

const git = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

let tmp: string, repo: string, wt: string, t: Target;
const write = async (dir: string, file: string, text: string | Buffer) => {
  await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await writeFile(path.join(dir, file), text);
};
const commit = (dir: string, message: string) => {
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", message);
};
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "squadm-")));
  repo = path.join(tmp, "repo");
  await mkdir(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "t");
  git(repo, "config", "user.email", "t@t");
  await write(repo, ".gitignore", ".env\nlocal/\n");
  await write(repo, "a.txt", "one\ntwo\nthree\n");
  await write(repo, "gone.txt", "gone\n");
  await write(repo, "old-name.txt", "same content\nline\nline\nline\n");
  commit(repo, "init");
  wt = (await ensureWorktree(repo, path.join(tmp, "wt"), "one")).cwd;
  t = { dir: repo, branch: "gaon/one", worktree: wt };
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

/** 폴더의 모든 파일(.git 제외)과 내용. */
async function files(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const rel = path.relative(dir, path.join(e.parentPath, e.name));
    if (rel === ".git" || rel.startsWith(`.git${path.sep}`) || e.isDirectory()) continue;
    out[rel] = await readFile(path.join(dir, rel), "utf8");
  }
  return out;
}
/** 합치기 전과 같아야 하는 것. */
const now = async () => ({
  branch: git(repo, "branch", "--show-current"),
  head: git(repo, "rev-parse", "HEAD"),
  status: git(repo, "status", "--porcelain", "--untracked-files=all"),
  files: await files(repo),
});
const seen = async (): Promise<SquadSeen> => {
  const { into, head, tip, tree } = await compareSquadTask(t);
  return { into, head, tip, tree };
};
const merge = async (s?: SquadSeen) => mergeSquadTask(t, "one", s ?? (await seen()));
const hook = async (name: string, body: string) => {
  const file = path.join(repo, ".git", "hooks", name);
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
};
const work = async () => {
  await write(wt, "a.txt", "one\nTWO\nthree\n");
  await write(wt, "new.txt", "new\n");
  commit(wt, "work");
};

test("새 파일·삭제·이름 변경·바이너리와 커밋 안 한 것까지 보이고, 무시 파일은 빠진다. 보기만 해서는 아무것도 바뀌지 않는다", async () => {
  await write(wt, "a.txt", "one\nTWO\nthree\n");
  git(wt, "mv", "old-name.txt", "new-name.txt");
  commit(wt, "committed");
  await rm(path.join(wt, "gone.txt"));
  await write(wt, "bin.dat", Buffer.from([0, 1, 2, 0]));
  await write(wt, "fresh.txt", "fresh\n");
  await write(wt, ".env", "SECRET\n");
  await write(wt, "local/cache", "x\n");
  // 현재 가지에 그 뒤에 생긴 커밋은 하위 작업의 변경이 아니다.
  await write(repo, "mine.txt", "mine\n");
  commit(repo, "mine");
  const index = path.resolve(wt, git(wt, "rev-parse", "--git-path", "index").trim());
  // status는 index를 갱신할 수 있으므로 먼저 부르고 그 뒤의 index를 잰다.
  const changed = git(wt, "status", "--porcelain");
  const before = [await readFile(index), (await stat(index)).mtimeMs, await files(wt), git(wt, "rev-parse", "HEAD"), changed];

  const view = await compareSquadTask(t);
  expect(view.files.map((f) => [f.status, f.path, f.from, !!f.binary, !!f.uncommitted])).toEqual([
    ["M", "a.txt", undefined, false, false],
    ["A", "bin.dat", undefined, true, true],
    ["A", "fresh.txt", undefined, false, true],
    ["D", "gone.txt", undefined, false, true],
    ["R", "new-name.txt", "old-name.txt", false, false],
  ]);
  expect(view.diffs.map((d) => d.path)).toEqual(["a.txt", "fresh.txt", "gone.txt"]);
  expect([view.into, view.branch, view.conflicts]).toEqual(["main", "gaon/one", []]);
  // status를 마지막에 부르면 index를 갱신할 수 있어 index를 먼저 견준다.
  expect([await readFile(index), (await stat(index)).mtimeMs, await files(wt), git(wt, "rev-parse", "HEAD"), git(wt, "status", "--porcelain")]).toEqual(before);
});

test("합치면 커밋 안 한 것은 하위 가지에 커밋하고 합치기 커밋을 만든다. add -f로 올려 둔 무시 파일도 넣지 않는다", async () => {
  await work();
  await write(wt, "fresh.txt", "fresh\n");
  await write(wt, ".env", "SECRET\n");
  git(wt, "add", "-f", ".env");
  const head = git(repo, "rev-parse", "HEAD").trim();
  const done = await merge();
  expect(done).toMatchObject({ into: "main", commit: git(repo, "rev-parse", "HEAD").trim() });
  expect(done.warning).toBeUndefined();
  expect(git(repo, "rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ").slice(1)).toEqual([head, git(repo, "rev-parse", "gaon/one").trim()]);
  expect(await files(repo)).toEqual({ ".gitignore": ".env\nlocal/\n", "a.txt": "one\nTWO\nthree\n", "gone.txt": "gone\n", "old-name.txt": "same content\nline\nline\nline\n", "new.txt": "new\n", "fresh.txt": "fresh\n" });
  expect(git(repo, "log", "--all", "--format=%H", "--", ".env")).toBe("");
  expect(await readFile(path.join(wt, ".env"), "utf8")).toBe("SECRET\n");
});

test("worktree를 지웠으면 가지의 커밋만 비교하고 합친다", async () => {
  await work();
  git(repo, "worktree", "remove", wt);
  t = { dir: repo, branch: "gaon/one" };
  await merge();
  expect((await files(repo))["new.txt"]).toBe("new\n");
});

test.each([
  ["하위 작업 파일이", async () => write(wt, "a.txt", "changed\n")],
  ["하위 가지의 커밋이", async () => void git(wt, "commit", "-q", "--allow-empty", "-m", "x")],
  ["현재 가지의 HEAD가", async () => void git(repo, "commit", "-q", "--allow-empty", "-m", "x")],
  ["현재 가지가(HEAD는 같고)", async () => void git(repo, "switch", "-q", "-c", "other")],
] as [string, () => Promise<unknown>][])("본 뒤 %s 바뀌면 거부한다", async (_, change) => {
  await work();
  const s = await seen();
  await change();
  const before = await now();
  await expect(merge(s)).rejects.toThrow("바뀌었습니다");
  expect(await now()).toEqual(before);
});

test("충돌하면 미리 알리고, 합치기를 눌러도 현재 폴더와 하위 가지 모두 그대로다", async () => {
  await work();
  await write(wt, "a.txt", "one\nTHEIRS\nthree\n");
  await write(repo, "a.txt", "one\nOURS\nthree\n");
  commit(repo, "ours");
  await write(repo, "untracked.txt", "keep\n");
  const tip = git(repo, "rev-parse", "gaon/one");
  expect((await compareSquadTask(t)).conflicts).toEqual(["a.txt"]);
  const before = await now();
  await expect(merge()).rejects.toThrow("충돌");
  expect(await now()).toEqual(before);
  expect(git(repo, "rev-parse", "gaon/one")).toBe(tip);
});

test.each([
  ["pre-merge-commit", "exit 1"],
  ["commit-msg", 'grep -q "분업 합치기" "$1" && { echo 메시지 거절 >&2; exit 1; }; exit 0'],
])("합치기 커밋을 %s 훅이 막으면 원래 상태로 되돌린다", async (name, body) => {
  await work();
  await write(repo, "untracked.txt", "keep\n");
  await write(repo, ".env", "MINE\n");
  await hook(name, body);
  const before = await now();
  await expect(merge()).rejects.toThrow("원래 상태로 되돌렸습니다");
  expect(await now()).toEqual(before);
  expect(await stat(path.join(repo, ".git", "MERGE_HEAD")).then(() => true, () => false)).toBe(false);
});

test("되돌린 뒤에도 원래와 다르면 성공처럼 말하지 않고 지금 상태를 알리며, 파일을 지우지 않는다", async () => {
  await work();
  await hook("pre-merge-commit", "echo 흔적 > left-by-hook.txt; exit 1");
  const head = git(repo, "rev-parse", "HEAD");
  const error = await merge().then(
    () => "",
    (e: Error) => e.message,
  );
  expect(error).toContain("원래대로 되돌리지 못했습니다");
  expect(error).toContain("left-by-hook.txt");
  expect(git(repo, "rev-parse", "HEAD")).toBe(head);
  expect(await readFile(path.join(repo, "left-by-hook.txt"), "utf8")).toBe("흔적\n");
});

test("하위 가지 커밋을 훅이 막으면 합치지 않고 이유를 보이며 index를 되돌린다", async () => {
  await work();
  await write(wt, "fresh.txt", "fresh\n");
  await hook("pre-commit", "echo 린트 실패 >&2; exit 1");
  const before = await now();
  const task = [git(wt, "rev-parse", "HEAD"), git(wt, "status", "--porcelain")];
  let committed = false;
  await expect(mergeSquadTask(t, "one", await seen(), () => (committed = true))).rejects.toThrow("린트 실패");
  expect([await now(), committed]).toEqual([before, false]);
  expect([git(wt, "rev-parse", "HEAD"), git(wt, "status", "--porcelain")]).toEqual(task);
});

test("커밋 훅이 내용을 바꾸면 합치지 않는다", async () => {
  await write(wt, "fresh.txt", "fresh\n");
  await hook("pre-commit", "echo added > by-hook.txt; git add by-hook.txt");
  const before = await now();
  await expect(merge()).rejects.toThrow("훅이 내용을 바꿔");
  expect(await now()).toEqual(before);
});

test.each([
  ["고친 파일", async () => write(repo, "a.txt", "mine\n")],
  ["올려 둔 새 파일", async () => (await write(repo, "staged.txt", "s\n"), git(repo, "add", "staged.txt"))],
] as [string, () => Promise<unknown>][])("현재 폴더에 커밋 안 한 %s이 있으면 거부한다", async (_, dirty) => {
  await work();
  await dirty();
  const before = await now();
  await expect(merge()).rejects.toThrow("커밋하지 않은 변경");
  expect(await now()).toEqual(before);
});

test.each([
  ["추적 안 된 파일", "new.txt", async () => write(repo, "new.txt", "MINE\n")],
  // git은 무시 파일을 말없이 덮어쓴다.
  ["무시 파일", "local/data", async () => write(repo, "local/data", "MINE\n")],
  ["폴더 자리의 추적 안 된 파일", "deep/er/file.txt", async () => write(repo, "deep", "MINE\n")],
  ["파일 자리의 폴더 속 파일", "spot", async () => write(repo, "spot/inner", "MINE\n")],
  ["링크", "new.txt", async () => symlink("a.txt", path.join(repo, "new.txt"))],
] as [string, string, () => Promise<unknown>][])("%s과 겹치면 그대로 두고 거부한다", async (_, incoming, mine) => {
  await write(wt, incoming, "theirs\n");
  git(wt, "add", "-f", incoming);
  git(wt, "commit", "-qm", "work");
  await mine();
  const before = await now();
  await expect(merge()).rejects.toThrow("겹쳐 합치지 않았습니다");
  expect(await now()).toEqual(before);
});

test.each([
  ["merge", async () => void execFileSync("git", ["merge", "--no-commit", "--no-ff", "side"], { cwd: repo, stdio: "ignore" }), "MERGE_HEAD"],
  [
    "rebase",
    async () => {
      expect(() => execFileSync("git", ["rebase", "--exec", "false", "HEAD~1"], { cwd: repo, stdio: "ignore" })).toThrow();
    },
    "rebase-merge",
  ],
] as [string, () => Promise<unknown>, string][])("현재 폴더에 진행 중인 %s가 있으면 시작하지 않고 건드리지 않는다", async (name, start, mark) => {
  await work();
  git(repo, "switch", "-q", "-c", "side");
  await write(repo, "side.txt", "side\n");
  commit(repo, "side");
  git(repo, "switch", "-q", "main");
  await write(repo, "main.txt", "m\n");
  commit(repo, "main");
  const s = await seen();
  await start();
  const before = await now();
  await expect(merge(s)).rejects.toThrow(`진행 중인 ${name}`);
  expect(await now()).toEqual(before);
  await stat(path.join(repo, ".git", mark));
});

test("HEAD가 분리돼 있거나 합칠 것이 없으면 거부한다", async () => {
  await expect(merge()).rejects.toThrow("합칠 변경이 없습니다");
  await work();
  git(repo, "switch", "-q", "--detach");
  await expect(merge()).rejects.toThrow("분리");
});
