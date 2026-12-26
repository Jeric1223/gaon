import { afterEach, beforeEach, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { watch } from "node:fs";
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
  // 감시가 켜지기 전의 쓰기는 뒤늦은 대조가 알리므로 첫 알림은 상한(5초)까지 기다리고, 그 뒤 더 오지 않는지 본다.
  for (let i = 0; i < 500 && !n; i++) await sleep(10);
  await sleep(1200);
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

/** 알림을 손으로 보내는 감시자. 운영체제가 놓치거나 나눠 주는 것을 만든다. */
function fakeWatch() {
  let notify = () => {};
  const watcher = Object.assign(new EventEmitter(), { closed: false, close: () => void (watcher.closed = true) });
  const listen = ((_dir: string, _options: object, listener: () => void) => ((notify = listener), watcher)) as unknown as typeof watch;
  return { listen, notify: () => notify(), watcher };
}

test("알림을 놓쳐도 바뀐 것이 있으면 뒤늦게 한 번 부른다", async () => {
  let n = 0;
  const stop = watchPack(dir, () => void n++, 50, fakeWatch().listen);
  await writeFile(path.join(dir, "widgets", "a.html"), "a");
  await sleep(1400);
  stop();
  expect(n).toBe(1);
});

test("알림이 없고 바뀐 것도 없으면 부르지 않는다", async () => {
  let n = 0;
  await writeFile(path.join(dir, "pack.json"), "{}");
  const stop = watchPack(dir, () => void n++, 50, fakeWatch().listen);
  await sleep(1400);
  stop();
  expect(n).toBe(0);
});

test("짧은 디바운스를 줘도 벌어져 온 묶음은 한 번으로 모은다", async () => {
  let n = 0;
  const f = fakeWatch();
  const stop = watchPack(dir, () => void n++, 10, f.listen);
  f.notify();
  await sleep(60);
  f.notify();
  await sleep(1400);
  stop();
  expect(n).toBe(1);
});

test("멈추거나 감시가 끊기면 뒤늦은 대조도 하지 않는다", async () => {
  let n = 0;
  const [a, b] = [fakeWatch(), fakeWatch()];
  watchPack(dir, () => void n++, 50, a.listen)();
  watchPack(dir, () => void n++, 50, b.listen);
  b.watcher.emit("error", new Error("x"));
  await writeFile(path.join(dir, "pack.json"), "{}");
  await sleep(1400);
  expect([n, a.watcher.closed, b.watcher.closed]).toEqual([0, true, true]);
});
