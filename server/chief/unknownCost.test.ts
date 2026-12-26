// 금액을 알 수 없는 실행(Codex 등)은 0원이 아니다. 엔진·판단·작업 턴·시계는 가짜다.
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as yagami from "@justin06lee/yagami";
import type { ChatEvent } from "../../shared/protocol";
import { ranWithoutCost } from "../goal/cost";
import { createJudge, type Judge } from "../goal/judge";
import { GoalRunner, type GoalHost, type TurnResult } from "../goal/runner";
import { GoalStore } from "../goal/store";
import { openSession, type ChatSession } from "../harness/manager";
import { GoalLimits } from "./limits";

const real = { ...yagami };
let engineDone: Record<string, unknown> = {};
beforeAll(
  () =>
    void mock.module("@justin06lee/yagami", () => ({
      ...real,
      createProvider: () => ({
        openSession: () => ({
          id: "t1",
          async *send() {
            yield { type: "done", ...engineDone };
          },
          close: async () => {},
        }),
        listModels: async () => [],
      }),
      isSessionProvider: () => true,
    })),
);
afterAll(() => void mock.module("@justin06lee/yagami", () => real));

const until = async (cond: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 500 && !(await cond()); i++) await Bun.sleep(2);
};

async function run(opts: { turns: TurnResult[]; maxUsd?: number; judgeCost?: number; settings?: { maxConcurrent: number; dailyUsd: number } }) {
  const limits = new GoalLimits();
  await limits.setSettings(opts.settings ?? { maxConcurrent: 4, dailyUsd: 20 });
  const store = new GoalStore();
  let turns = 0;
  // 마지막 턴 뒤에는 끝났다고 판단한다.
  const judge: Judge = async () => ({ decision: turns < opts.turns.length ? { action: "instruct", text: "해", note: "n" } : { action: "done", evidence: "e", note: "n" }, costUsd: opts.judgeCost ?? 0 });
  const host: GoalHost = { instruct: async () => opts.turns[turns++]!, diffStat: async () => "", changed: () => {}, verify: async () => ({ ok: true, output: "" }) };
  const runner = new GoalRunner(store, judge, host, undefined, limits);
  const goal = await runner.start({ text: "목표", workspaceId: "/w", chatId: "a", cwd: "/w", ...(opts.maxUsd ? { maxUsd: opts.maxUsd } : {}) });
  const get = async () => (await store.all()).find((g) => g.id === goal.id)!;
  await until(async () => ["done", "paused", "failed"].includes((await get()).status));
  return { limits, goal: await get(), turns: () => turns };
}
const unknown: TurnResult = { reply: "ok", costUnknown: true };

test("금액을 모르는 턴은 0이 아니라 목표의 비용 상한 전체를 그날 쓴 것으로 친다", async () => {
  const t = await run({ turns: [unknown], maxUsd: 7 });
  expect(await t.limits.spentToday()).toBe(7);
  expect(t.goal).toMatchObject({ status: "done", costUnknown: true, costUsd: 0 });
});

test("같은 목표의 턴이 여러 번이어도 하루에 한 번만 친다", async () => {
  const t = await run({ turns: [unknown, unknown, unknown], maxUsd: 7 });
  expect(t.turns()).toBe(3);
  expect(await t.limits.spentToday()).toBe(7);
});

test("비용 상한이 없는 목표는 하루 상한을 동시 목표 수로 나눈 몫을 친다", async () => {
  const t = await run({ turns: [unknown, unknown] });
  expect(await t.limits.spentToday()).toBe(5);
});

test("금액을 아는 판단 비용은 따로 더한다", async () => {
  const t = await run({ turns: [unknown, unknown], maxUsd: 7, judgeCost: 0.5 });
  // 판단 3번(지시 2번 + 끝).
  expect(await t.limits.spentToday()).toBe(8.5);
});

test("금액이 0으로 온 턴은 모르는 것이 아니다", async () => {
  const t = await run({ turns: [{ reply: "ok", costUsd: 0 }], maxUsd: 7 });
  expect(await t.limits.spentToday()).toBe(0);
  expect(t.goal.costUnknown).toBeUndefined();
});

test("통째로 친 것이 하루 상한에 닿으면 턴 경계에서 멈춘다", async () => {
  const t = await run({ turns: [unknown, unknown], maxUsd: 7, settings: { maxConcurrent: 3, dailyUsd: 7 } });
  expect(t.turns()).toBe(1);
  expect(t.goal).toMatchObject({ status: "paused", pauseReason: expect.stringContaining("하루 비용 상한") });
});

test("통째로 친 목표의 남은 금액을 다시 잡지 않는다", async () => {
  const limits = new GoalLimits();
  await limits.setSettings({ maxConcurrent: 3, dailyUsd: 20 });
  await limits.unknown("a", 12);
  const g = (id: string, maxUsd: number) => ({ id, maxUsd, costUsd: 0, status: "running" as const, createdAt: 1 }) as never;
  // 친 금액 12 + 새 목표 8 = 20. 도는 목표 a의 12를 또 잡으면 거절된다.
  expect(await limits.refusal([g("a", 12)], g("b", 8))).toBeUndefined();
  expect(await limits.refusal([g("a", 12)], g("b", 9))).toContain("남은 금액");
});

test("앱을 다시 켜도 남고, 날이 바뀌면 새로 센다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "unk-"));
  try {
    let now = new Date(2026, 11, 26, 12).getTime();
    const first = new GoalLimits(dir, () => now);
    await first.unknown("a", 3);
    await first.spend(1);
    const again = new GoalLimits(dir, () => now);
    await again.unknown("a", 3);
    expect(await again.spentToday()).toBe(4);
    now += 86_400_000;
    expect(await again.spentToday()).toBe(0);
    await again.unknown("a", 3);
    expect(await again.spentToday()).toBe(3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("모델을 부르기 전의 실패는 치지 않고, 돌다가 실패한 것은 모르는 것으로 센다", () => {
  for (const e of ["needs-login", "not-installed", "refused"]) expect(ranWithoutCost(undefined, e)).toBe(false);
  for (const e of [undefined, "failed", "limit"]) expect(ranWithoutCost(undefined, e)).toBe(true);
  expect(ranWithoutCost(0)).toBe(false);
});

test("Codex 턴은 금액이 오면 그대로 싣고, 안 오면 비워 둔다(0으로 채우지 않는다)", async () => {
  const session = openSession({ harness: "codex", cwd: "/w", mcp: undefined, askPermission: async () => ({ allow: false }) });
  const done = async () => {
    const events: ChatEvent[] = [];
    for await (const e of session.send("해")) events.push(e);
    return events.find((e) => e.type === "done")!;
  };
  engineDone = {};
  expect(await done()).toEqual({ type: "done", sessionId: "t1" });
  engineDone = { costUsd: 0.42 };
  expect(await done()).toEqual({ type: "done", sessionId: "t1", costUsd: 0.42 });
});

test("판단 세션이 금액 없이 끝나면 모르는 것으로 알린다", async () => {
  const fake = (event: ChatEvent) => () => ({ async *send() { yield event; }, close: async () => {}, interrupt: async () => {} }) as unknown as ChatSession;
  const input = { goal: { text: "t", cwd: "/w", model: "sonnet", step: 1, maxSteps: 3, log: [] } as never, lastReply: "", diffStat: "", userNotes: [] };
  expect(await createJudge(fake({ type: "done" }))(input)).toMatchObject({ costUsd: 0, costUnknown: true });
  expect((await createJudge(fake({ type: "done", costUsd: 0.1 }))(input)).costUnknown).toBeUndefined();
  await expect(createJudge(fake({ type: "error", kind: "failed", message: "x" }))(input)).rejects.toMatchObject({ costUnknown: true });
  await expect(createJudge(fake({ type: "error", kind: "needs-login", message: "x" }))(input)).rejects.toMatchObject({ costUnknown: false });
});
