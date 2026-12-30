// 기존 목표 실행기에 상한을 걸었을 때. 판단·작업 턴·시계는 가짜다.
import { expect, test } from "bun:test";
import type { Goal } from "../../shared/protocol";
import type { Decision, Judge } from "../goal/judge";
import { GoalRunner, type GoalHost, type TurnResult } from "../goal/runner";
import { GoalStore } from "../goal/store";
import { GoalLimits } from "./limits";

const go = (): Decision => ({ action: "instruct", text: "해", note: "n" });
const done: Decision = { action: "done", evidence: "e", note: "n" };
const until = async (cond: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 300 && !(await cond()); i++) await Bun.sleep(2);
};

async function setup(settings: { maxConcurrent: number; dailyUsd: number }, opts: { judge?: Judge; turn?: () => Promise<TurnResult>; now?: () => number } = {}) {
  const limits = new GoalLimits(undefined, opts.now);
  await limits.setSettings(settings);
  const store = new GoalStore();
  const sent: string[] = [];
  let judged = 0;
  const judge: Judge = opts.judge ?? (async () => (judged++, { decision: go(), costUsd: 0 }));
  const host: GoalHost = {
    // 끝나지 않는 턴: 목표가 "도는 중"으로 남는다.
    instruct: async (g) => (sent.push(g.chatId), opts.turn ? opts.turn() : new Promise<TurnResult>(() => {})),
    diffStat: async () => "",
    changed: () => {},
    verify: async () => ({ ok: true, output: "" }),
  };
  const runner = new GoalRunner(store, judge, host, opts.now, limits);
  const start = (chatId: string, over = {}) => runner.start({ text: "목표", workspaceId: "/w", chatId, cwd: "/w", ...over });
  const get = async (id: string) => (await store.all()).find((g) => g.id === id)!;
  return { limits, store, runner, start, get, sent, judged: () => judged };
}

test("동시에 두 번 시작해도 상한만큼만 시작한다", async () => {
  const t = await setup({ maxConcurrent: 1, dailyUsd: 10 });
  const got = await Promise.allSettled([t.start("a"), t.start("b")]);
  expect(got.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect((await t.store.all()).length).toBe(1);
});

test("막힌 시작은 저장하지 않고, 그 채팅의 일시정지한 목표도 그대로 둔다", async () => {
  const t = await setup({ maxConcurrent: 1, dailyUsd: 10 });
  const old = await t.start("a");
  await t.runner.pause(old.id, "일시정지");
  await t.start("b");
  await expect(t.start("a")).rejects.toThrow("동시에 도는 목표가 상한(1개)");
  expect((await t.store.all()).length).toBe(2);
  expect((await t.get(old.id)).status).toBe("paused");
});

test("재개도 상한을 보고, 이유를 목표에 남긴다", async () => {
  const t = await setup({ maxConcurrent: 1, dailyUsd: 10 });
  const a = await t.start("a");
  await t.runner.pause(a.id, "일시정지");
  await t.start("b");
  await expect(t.runner.resume(a.id)).rejects.toThrow("동시에 도는 목표가 상한(1개)");
  expect(await t.get(a.id)).toMatchObject({ status: "paused", pauseReason: expect.stringContaining("설정 → 비서") });
});

test("예약한 목표는 시작하는 시각에 상한을 보고, 막히면 이유와 함께 일시정지한다", async () => {
  const t = await setup({ maxConcurrent: 1, dailyUsd: 10 });
  await t.start("a");
  const b = await t.start("b", { startAt: Date.now() + 30 });
  expect(b.status).toBe("scheduled");
  await until(async () => (await t.get(b.id)).status === "paused");
  expect((await t.get(b.id)).pauseReason).toContain("동시에 도는 목표가 상한(1개)");
  expect(t.sent).toEqual(["a"]);
});

test("하루 상한을 넘으면 도는 턴은 마저 끝내고 턴 경계에서 일시정지한다", async () => {
  let finish!: (r: TurnResult) => void;
  const turn = new Promise<TurnResult>((r) => (finish = r));
  const t = await setup({ maxConcurrent: 3, dailyUsd: 1 }, { turn: () => turn });
  const a = await t.start("a");
  await until(() => t.sent.length === 1);
  await t.limits.spend(5);
  expect((await t.get(a.id)).status).toBe("running");
  finish({ reply: "ok", costUsd: 0.2 });
  await until(async () => (await t.get(a.id)).status === "paused");
  expect((await t.get(a.id)).pauseReason).toContain("하루 비용 상한($1)");
  expect([t.judged(), t.sent.length]).toEqual([1, 1]);
  expect(await t.limits.spentToday()).toBeCloseTo(5.2);
});

test("동시 상한을 낮추면 늦게 만든 목표가 턴 경계에서 멈춘다", async () => {
  const finish: ((r: TurnResult) => void)[] = [];
  let at = 1000;
  const t = await setup({ maxConcurrent: 2, dailyUsd: 10 }, { turn: () => new Promise((r) => finish.push(r)), now: () => at++ });
  const a = await t.start("a", { maxUsd: 1 });
  const b = await t.start("b", { maxUsd: 1 });
  await until(() => finish.length === 2);
  await t.limits.setSettings({ maxConcurrent: 1, dailyUsd: 10 });
  for (const f of finish.splice(0)) f({ reply: "ok" });
  await until(async () => (await t.get(b.id)).status === "paused");
  await until(() => finish.length === 1);
  expect((await t.get(a.id)).status).toBe("running");
  expect((await t.get(b.id)).pauseReason).toContain("상한(1개)을 넘었습니다");
});

test("판단과 작업 턴의 비용을 장부에 더하고, 실패한 판단이 쓴 비용도 센다", async () => {
  const decisions = [go(), done];
  const t = await setup({ maxConcurrent: 3, dailyUsd: 10 }, { judge: async () => ({ decision: decisions.shift(), costUsd: 0.1 }), turn: async () => ({ reply: "ok", costUsd: 0.3 }) });
  const a = await t.start("a");
  await until(async () => (await t.get(a.id)).status === "done");
  expect(await t.limits.spentToday()).toBeCloseTo(0.5);
  const bad = await setup({ maxConcurrent: 3, dailyUsd: 10 }, { judge: async () => Promise.reject(Object.assign(new Error("판단 실패"), { costUsd: 0.7 })) });
  const b = await bad.start("b");
  await until(async () => (await bad.get(b.id)).status === "paused");
  expect((await bad.get(b.id)).costUsd).toBeCloseTo(0.7);
  expect(await bad.limits.spentToday()).toBeCloseTo(0.7);
});

test("자정을 넘긴 목표의 비용은 턴이 끝난 날짜에 더한다", async () => {
  let at = new Date(2026, 11, 26, 23, 59).getTime();
  let finish!: (r: TurnResult) => void;
  const turn = new Promise<TurnResult>((r) => (finish = r));
  const decisions: Decision[] = [go(), done];
  const t = await setup({ maxConcurrent: 3, dailyUsd: 1 }, { judge: async () => ({ decision: decisions.shift(), costUsd: 0.6 }), turn: () => turn, now: () => at });
  const a = await t.start("a");
  await until(() => t.sent.length === 1);
  expect(await t.limits.spentToday()).toBeCloseTo(0.6);
  at = new Date(2026, 11, 27, 0, 1).getTime();
  finish({ reply: "ok", costUsd: 0.3 });
  // 어제 0.6을 썼어도 오늘은 0.3부터라 계속 돈다.
  await until(async () => (await t.get(a.id)).status === "done");
  expect(await t.limits.spentToday()).toBeCloseTo(0.9);
});

test("하루 상한을 넘었으면 권한 요청을 비서에게 맡기지 않는다", async () => {
  const t = await setup({ maxConcurrent: 3, dailyUsd: 1 });
  await t.start("a", { autonomy: "auto" });
  await until(() => t.sent.length === 1);
  await t.limits.spend(2);
  const judged = t.judged();
  expect(await t.runner.permission("/w", "a", { tool: "Read", input: { file_path: "/w/a" } })).toEqual({ toPerson: "비용 상한에 닿음" });
  expect(t.judged()).toBe(judged);
});
