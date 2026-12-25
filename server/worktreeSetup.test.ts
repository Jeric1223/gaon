// worktree 준비 설정 저장. 임시 폴더만 쓴다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseSetup, SetupStore } from "./worktreeSetup";

let tmp: string, file: string, a: string, b: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "setup-")));
  file = path.join(tmp, "settings", "worktree-setup.json");
  [a, b] = [path.join(tmp, "a"), path.join(tmp, "a", "sub")];
  await mkdir(b, { recursive: true });
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const setup = { command: "bun install", files: [".env.local"] };

test("폴더별로 따로 저장하고, 새로 읽어도(재시작) 그대로다", async () => {
  const store = new SetupStore(file);
  await store.save(a, setup);
  await store.save(b, { command: "npm ci", files: [] });
  const again = new SetupStore(file);
  expect(await again.get(a)).toEqual({ setup });
  expect(await again.get(b)).toEqual({ setup: { command: "npm ci", files: [] } });
  expect(await again.get(tmp)).toEqual({});
});

test("동시에 저장해도 서로의 폴더를 지우지 않고, 링크로 연 같은 폴더는 같은 설정이다", async () => {
  const store = new SetupStore(file);
  await Promise.all([store.save(a, setup), store.save(b, { command: "x", files: [] })]);
  expect(Object.keys(JSON.parse(await readFile(file, "utf8"))).sort()).toEqual([a, b]);
  await symlink(a, path.join(tmp, "ln"));
  expect(await store.get(path.join(tmp, "ln"))).toEqual({ setup });
});

test("명령과 파일을 모두 비우면 지운다", async () => {
  const store = new SetupStore(file);
  await store.save(a, setup);
  await store.save(a, { command: "  ", files: ["", " "] });
  expect(await store.get(a)).toEqual({});
});

test("잘못된 값은 저장하지 않고 파일이 그대로다", async () => {
  const store = new SetupStore(file);
  await store.save(a, setup);
  const before = await readFile(file, "utf8");
  const bad = [
    null,
    { command: 1, files: [] },
    { command: "x", files: "a" },
    { command: "x", files: [1] },
    { command: "x\0y", files: [] },
    { command: "x".repeat(4001), files: [] },
    ...["/etc/passwd", "~/x", "../x", "a/../../x", ".git/config", "a/.GIT/x", ".", "a\nb", "a\0b", "x".repeat(301)].map((f) => ({ command: "x", files: [f] })),
    { command: "x", files: Array.from({ length: 51 }, (_, i) => `f${i}`) },
  ];
  for (const input of bad) await expect(store.save(a, input)).rejects.toThrow();
  expect(await readFile(file, "utf8")).toBe(before);
  expect(parseSetup({ command: " x ", files: [" .env ", ".env", "a..b/.gitignore"] })).toEqual({ command: "x", files: [".env", "a..b/.gitignore"] });
});

test("깨진 파일은 쓸 설정이 없고(이유를 알림), 저장하면 .bad로 남기고 새로 만든다", async () => {
  await mkdir(path.dirname(file), { recursive: true });
  for (const text of ["{", "[]", "null", '"x"', ""]) {
    await writeFile(file, text);
    expect(await new SetupStore(file).get(a)).toEqual({ error: expect.stringContaining("깨져 있어") });
  }
  await writeFile(file, "{ 망가짐");
  await new SetupStore(file).save(a, setup);
  expect(await readFile(`${file}.bad`, "utf8")).toBe("{ 망가짐");
  expect(await new SetupStore(file).get(a)).toEqual({ setup });
});

test("파일 속 값이 이상한 폴더의 설정은 쓰지 않는다", async () => {
  await mkdir(path.dirname(file), { recursive: true });
  for (const entry of [{ command: ["rm"], files: [] }, { command: "x", files: ["../x"] }, "rm -rf", null]) {
    await writeFile(file, JSON.stringify({ [a]: entry, [b]: setup }));
    const got = await new SetupStore(file).get(a);
    expect(got.setup).toBeUndefined();
    expect(got.error).toContain("쓰지 않습니다");
    expect(await new SetupStore(file).get(b)).toEqual({ setup });
  }
});
