import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { phoneChanges, phoneDiff } from "./changes";

let tmp: string;
let dir: string;
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...args], { cwd: dir, stdio: "ignore" });
const put = (name: string, text: string | Buffer) => writeFile(path.join(dir, name), text);

beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "phone-changes-"));
  dir = path.join(tmp, "repo");
  await mkdir(path.join(dir, "app"), { recursive: true });
  await writeFile(path.join(tmp, "outside.txt"), "밖의 비밀");
  git("init");
  await put(".gitignore", ".env\n");
  await put(".env", "KEY=비밀");
  await put("a.txt", "1\n2\n");
  await put("same.txt", "그대로");
  await put("app/b.txt", "b\n");
  git("add", ".");
  git("commit", "-m", "init");
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

test("바뀐 파일만 목록에 있고 그 diff를 읽는다", async () => {
  await put("a.txt", "1\n둘\n");
  await put("새 파일.txt", "x\n");
  expect(await phoneChanges(dir)).toEqual({ repo: true, branch: "main", files: [{ path: "a.txt", xy: " M" }, { path: "새 파일.txt", xy: "??" }] });
  expect(await phoneDiff(dir, "a.txt")).toMatchObject({ diff: { path: "a.txt", added: 1, removed: 1 } });
  expect(await phoneDiff(dir, "새 파일.txt")).toMatchObject({ diff: { created: true, added: 1 } });
});

test("목록에 없는 경로는 읽지 않는다: 무시된 파일·안 바뀐 파일·절대 경로·저장소 밖·옵션·돌려 쓴 경로", async () => {
  await put("a.txt", "1\n둘\n");
  for (const p of [".env", "same.txt", path.join(dir, "a.txt"), "/etc/passwd", "../outside.txt", "app/../a.txt", "./a.txt", "--no-index", ".git/config", "app", "."]) {
    await expect(phoneDiff(dir, p)).rejects.toThrow("바뀐 파일 목록에 없는 파일입니다");
  }
});

test("새로 만든 링크는 가리키는 경로만 보이고 밖의 내용은 읽지 않는다", async () => {
  await symlink(path.join(tmp, "outside.txt"), path.join(dir, "ln"));
  const r = JSON.stringify(await phoneDiff(dir, "ln"));
  expect(r).toContain("outside.txt");
  expect(r).not.toContain("밖의 비밀");
});

test("저장소의 일부만 연 워크스페이스에서는 그 폴더 밖의 변경을 보이지도 읽지도 않는다", async () => {
  await put("a.txt", "바뀜");
  await put("app/b.txt", "바뀜");
  const app = path.join(dir, "app");
  expect((await phoneChanges(app)).files).toEqual([{ path: "app/b.txt", xy: " M" }]);
  await expect(phoneDiff(app, "a.txt")).rejects.toThrow("목록에 없는");
  expect(await phoneDiff(app, "app/b.txt")).toMatchObject({ diff: { path: "app/b.txt" } });
});

test("저장소가 아니면 repo가 false이고 아무 파일도 읽지 않는다", async () => {
  await rm(path.join(dir, ".git"), { recursive: true });
  expect(await phoneChanges(dir)).toEqual({ repo: false, branch: "", files: [] });
  await expect(phoneDiff(dir, "a.txt")).rejects.toThrow("목록에 없는");
});

test("바이너리는 null, 너무 큰 새 파일은 이유를 알리고, 아주 긴 줄은 자른다", async () => {
  await put("bin", Buffer.from([1, 0, 2, 0]));
  await put("big.txt", "가".repeat(400_000));
  await put("long.txt", "x".repeat(5000));
  expect(await phoneDiff(dir, "bin")).toEqual({ diff: null });
  expect(await phoneDiff(dir, "big.txt")).toEqual({ diff: null, error: "파일이 너무 커서 보여 줄 수 없습니다" });
  const line = (await phoneDiff(dir, "long.txt")).diff!.hunks[0]!.lines[0]!.text;
  expect(line.length).toBeLessThan(1100);
  expect(line).toContain("4000자 더 있음");
});

test("읽기에 실패해도 이 컴퓨터의 경로나 명령을 보내지 않는다", async () => {
  // 폴더 안의 다른 저장소는 상태에 "nested/"로 나오고 파일로는 읽을 수 없다.
  await mkdir(path.join(dir, "nested"));
  execFileSync("git", ["init"], { cwd: path.join(dir, "nested"), stdio: "ignore" });
  await put("nested/x", "x");
  const files = (await phoneChanges(dir)).files.map((f) => f.path);
  expect(files).toEqual(["nested/"]);
  const r = await phoneDiff(dir, "nested/");
  expect(r.diff).toBeNull();
  expect(JSON.stringify(r)).not.toContain(tmp);
});
