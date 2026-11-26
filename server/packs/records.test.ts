import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PackRecord } from "../../shared/pack";
import { startRecords } from "./records";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "records-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** 가짜 시계: tick()이 서버의 주기 확인 한 번이다. */
function clock(start: number) {
  let t = start;
  let check: (() => Promise<void>) | undefined;
  return {
    now: () => t,
    every: (fn: () => Promise<void>) => ((check = fn), () => void (check = undefined)),
    async advance(ms: number) { t += ms; await check?.(); },
    get running() { return !!check; },
  };
}

const rec: PackRecord = { name: "networth", tool: "get_holdings", every: "5m", pick: { total: "summary.total", cash: "summary.cash", missing: "a.b" } };
const csv = () => readFile(path.join(dir, ".gaon/records/networth.csv"), "utf8");

test("주기에 도달하면 한 줄을 덧붙이고, 첫 줄은 헤더, 없는 경로는 빈 칸", async () => {
  const c = clock(Date.UTC(2026, 10, 27, 0, 0));
  const calls: string[] = [];
  startRecords(dir, [rec], async (tool) => (calls.push(tool), { summary: { total: 100, cash: "1,000" } }), c);
  await c.advance(4 * 60_000);
  expect(calls).toEqual([]);
  await c.advance(60_000);
  await c.advance(60_000);
  await c.advance(4 * 60_000);
  expect(calls).toEqual(["get_holdings", "get_holdings"]);
  expect((await csv()).split("\n")).toEqual([
    "ts,total,cash,missing",
    `${new Date(Date.UTC(2026, 10, 27, 0, 5)).toISOString()},100,"1,000",`,
    `${new Date(Date.UTC(2026, 10, 27, 0, 10)).toISOString()},100,"1,000",`,
    "",
  ]);
});

test("놓친 회차는 채우지 않고 다음 회차부터 기록한다", async () => {
  const c = clock(0);
  const calls: number[] = [];
  startRecords(dir, [rec], async () => (calls.push(c.now()), {}), c);
  await c.advance(30 * 60_000);
  await c.advance(5 * 60_000);
  expect(calls).toEqual([30 * 60_000, 35 * 60_000]);
});

test("1d와 at은 그 시각(로컬)에 한 번 기록한다", async () => {
  const start = new Date(2026, 10, 27, 21, 0).getTime();
  const c = clock(start);
  const calls: number[] = [];
  startRecords(dir, [{ ...rec, every: "1d", at: "22:00" }], async () => (calls.push(c.now()), {}), c);
  await c.advance(59 * 60_000);
  expect(calls).toEqual([]);
  await c.advance(60_000);
  await c.advance(60 * 60_000);
  expect(calls).toEqual([new Date(2026, 10, 27, 22, 0).getTime()]);
});

test("조회가 실패하면 그 회차는 건너뛰고 onError로 알린다", async () => {
  const c = clock(0);
  const errors: string[] = [];
  startRecords(dir, [rec], async () => { throw new Error("boom"); }, { ...c, onError: (m) => errors.push(m) });
  await c.advance(5 * 60_000);
  expect(errors[0]).toContain("boom");
  expect(await csv().catch(() => "없음")).toBe("없음");
});

test("중지하면 더 이상 확인하지 않는다", async () => {
  const c = clock(0);
  const stop = startRecords(dir, [rec], async () => ({}), c);
  expect(c.running).toBe(true);
  stop();
  expect(c.running).toBe(false);
});
