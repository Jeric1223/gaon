import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { listBrowseDir } from "./browse";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "browse-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

test("폴더 안의 하위 폴더만 이름순으로 돌려준다(파일은 제외)", async () => {
  await mkdir(path.join(tmp, "b"));
  await mkdir(path.join(tmp, "a"));
  await writeFile(path.join(tmp, "f.txt"), "x");
  const r = await listBrowseDir(tmp);
  expect(r.path).toBe(path.resolve(tmp));
  expect(r.entries).toEqual([
    { name: "a", kind: "dir" },
    { name: "b", kind: "dir" },
  ]);
  expect(r.parent).toBe(path.dirname(path.resolve(tmp)));
});

test("경로 생략·빈 문자열은 홈 폴더를 연다", async () => {
  const r = await listBrowseDir();
  expect(r.path).toBe(path.resolve(process.env.HOME ?? ""));
  expect(r.parent).not.toBeNull();
});

test("~와 ~/x를 홈 기준으로 푼다", async () => {
  const home = process.env.HOME!;
  const nested = path.join(home, ".gaon-browse-test-" + Date.now());
  await mkdir(nested);
  try {
    const r = await listBrowseDir(`~/${path.basename(nested)}`);
    expect(r.path).toBe(nested);
  } finally {
    await rm(nested, { recursive: true, force: true });
  }
});

test("없는 경로·파일 경로는 에러 메시지를 담아 돌려준다", async () => {
  const missing = await listBrowseDir(path.join(tmp, "nope"));
  expect(missing.error).toContain("찾을 수 없습니다");
  expect(missing.entries).toEqual([]);

  const file = path.join(tmp, "x.txt");
  await writeFile(file, "x");
  const notDir = await listBrowseDir(file);
  expect(notDir.error).toContain("폴더가 아닙니다");
});

test("루트(/)에서는 parent가 null이다", async () => {
  const r = await listBrowseDir("/");
  expect(r.path).toBe("/");
  expect(r.parent).toBeNull();
});

test("읽을 권한이 없는 폴더는 예외 대신 error로 돌려준다", async () => {
  const locked = path.join(tmp, "locked");
  await mkdir(locked);
  await chmod(locked, 0o000);
  try {
    const r = await listBrowseDir(locked);
    expect(r.entries).toEqual([]);
    expect(r.error).toContain("읽을 수 없습니다");
  } finally {
    await chmod(locked, 0o755);
  }
});
