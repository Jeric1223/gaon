import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { watchPack } from "./watch";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "watch-"));
  await mkdir(path.join(dir, "widgets"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("하위 폴더 파일까지 감시하고 연달아 바뀌면 디바운스 뒤 한 번만 부른다", async () => {
  let n = 0;
  const stop = watchPack(dir, () => void n++, 50);
  await writeFile(path.join(dir, "pack.json"), "{}");
  await writeFile(path.join(dir, "widgets", "a.html"), "a");
  await writeFile(path.join(dir, "widgets", "b.html"), "b");
  await sleep(300);
  stop();
  expect(n).toBe(1);
});

test("멈춘 뒤에는 부르지 않는다", async () => {
  let n = 0;
  const stop = watchPack(dir, () => void n++, 50);
  stop();
  await writeFile(path.join(dir, "pack.json"), "{}");
  await sleep(200);
  expect(n).toBe(0);
});
