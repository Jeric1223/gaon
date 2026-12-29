import { expect, test } from "bun:test";
import { runPool, runWithRetry } from "./pool";

/** 돌린 순서와, 동시에 돈 최대 수(전체·alone)를 잰다. */
async function measure(names: string[], workers: number, alone: Set<string>) {
  const ran: string[] = [];
  const now = { all: 0, alone: 0 };
  const max = { all: 0, alone: 0 };
  await runPool(names, workers, alone, async (name) => {
    ran.push(name);
    now.all++;
    if (alone.has(name)) now.alone++;
    max.all = Math.max(max.all, now.all);
    max.alone = Math.max(max.alone, now.alone);
    await Bun.sleep(5);
    now.all--;
    if (alone.has(name)) now.alone--;
  });
  return { ran, max };
}

test("모두 한 번씩 돌리고 정한 수까지만 겹친다", async () => {
  const names = Array.from({ length: 10 }, (_, i) => `c${i}`);
  const { ran, max } = await measure(names, 3, new Set());
  expect([...ran].sort()).toEqual(names);
  expect(max.all).toBe(3);
});

test("alone끼리는 겹치지 않고 나머지는 그 옆에서 돈다", async () => {
  const names = ["e1", "e2", "a", "b", "e3", "c"];
  const { ran, max } = await measure(names, 3, new Set(["e1", "e2", "e3"]));
  expect([...ran].sort()).toEqual([...names].sort());
  expect(max).toEqual({ all: 3, alone: 1 });
});

test("alone만 남아도 빠뜨리지 않는다", async () => {
  const names = ["e1", "e2", "e3"];
  const { ran, max } = await measure(names, 3, new Set(names));
  expect(ran).toEqual(names);
  expect(max.all).toBe(1);
});

test("실패한 것만 모두 끝난 뒤 하나씩 다시 돌리고, 두 번 다 실패해야 실패다", async () => {
  const calls: string[] = [];
  let now = 0;
  let maxRetry = 0;
  const result = await runWithRetry(["ok", "flaky", "bad", "ok2"], 3, new Set(), async (name, retry) => {
    calls.push(retry ? `${name}*` : name);
    now++;
    if (retry) maxRetry = Math.max(maxRetry, now);
    await Bun.sleep(5);
    now--;
    return name.startsWith("ok") || (name === "flaky" && retry);
  });
  expect(result).toEqual({ failed: ["bad"], flaky: ["flaky"] });
  expect(calls.slice(0, 4).sort()).toEqual(["bad", "flaky", "ok", "ok2"]);
  expect(calls.slice(4).sort()).toEqual(["bad*", "flaky*"]);
  expect(maxRetry).toBe(1);
});

test("중단하면 다시 돌리지 않고 통과로 치지 않는다", async () => {
  let stopped = false;
  const calls: string[] = [];
  const result = await runWithRetry(["a", "b"], 1, new Set(), async (name) => {
    calls.push(name);
    stopped = true;
    return false;
  }, () => stopped);
  expect(calls).toEqual(["a"]);
  expect(result).toEqual({ failed: ["a"], flaky: [] });
});
