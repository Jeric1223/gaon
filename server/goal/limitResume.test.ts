import { expect, test } from "bun:test";
import type { Goal, Squad, UsageLimits } from "../../shared/protocol";
import { GoalLimits } from "../chief/limits";
import type { Decision } from "./judge";
import { RECHECK_MS, RESUME_AFTER_MS, resetAt, type Clock } from "./limitResume";
import { GoalRunner, type GoalHost, type TurnResult } from "./runner";
import { SquadRunner, type SquadHost, type Synth } from "./squad";
import { GoalStore, SquadStore } from "./store";

const HOUR = 3600_000;
const START = 1_000_000_000;
const go: Decision = { action: "instruct", text: "해", note: "n" };
const done: Decision = { action: "done", evidence: "e", note: "n" };
const limit: TurnResult = { reply: "", error: "limit" };
const full = (at = START + HOUR): UsageLimits => ({ fiveHour: 100, resets: { fiveHour: at } });

const until = async (cond: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 500 && !(await cond()); i++) await Bun.sleep(1);
  expect(await cond()).toBe(true);
};
const rest = () => Bun.sleep(10);

/** 손으로 돌리는 시계. */
function fakeClock() {
  let now = START;
  const timers = new Set<{ at: number; fn: () => void }>();
  const clock: Clock = {
    now: () => now,
    after: (ms, fn) => {
      const t = { at: now + ms, fn };
      timers.add(t);
      return () => void timers.delete(t);
    },
  };
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = [...timers].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers.delete(next);
      now = next.at;
      next.fn();
      await Bun.sleep(0);
    }
    now = end;
    await rest();
  };
  return { clock, advance, timers };
}

function setup(o: { usage?: Array<UsageLimits | null>; turns?: TurnResult[]; resume?: GoalHost["resume"]; limits?: GoalLimits } = {}) {
  const time = fakeClock();
  const usage = o.usage ?? [full()];
  const turns = o.turns ?? [limit];
  const decisions: Decision[] = [go, go, done];
  const asked: string[] = [];
  const host: GoalHost = {
    instruct: async () => turns.shift() ?? { reply: "ok" },
    diffStat: async () => "",
    changed: () => {},
    verify: async () => ({ ok: true, output: "" }),
    // 마지막 값은 계속 돌려준다.
    usage: async (_g, from) => (asked.push(from), usage.length > 1 ? usage.shift()! : usage[0]!),
    ...(o.resume ? { resume: o.resume } : {}),
  };
  const store = new GoalStore();
  const runner = new GoalRunner(store, async () => ({ decision: decisions.shift(), costUsd: 0.1 }), host, time.clock.now, o.limits, time.clock);
  const start = (over: { chatId?: string; maxUsd?: number } = {}) => runner.start({ text: "목표", workspaceId: "/w", chatId: "main", cwd: "/w", ...over });
  const get = async () => (await runner.list("/w"))[0]!;
  const settle = (status: Goal["status"]) => until(async () => (await get()).status === status);
  const scheduled = () => until(async () => (await get()).resumeAt !== undefined);
  return { ...time, runner, store, start, get, settle, scheduled, asked, host };
}

test("다 찬 창들 중 가장 늦은 리셋 시각, 모르거나 지났으면 없음", () => {
  const u: UsageLimits = { fiveHour: 100, weekly: 100, scoped: { label: "Opus", percent: 40 }, resets: { fiveHour: START + HOUR, weekly: START + 5 * HOUR, scoped: START + 9 * HOUR } };
  expect(resetAt(u, START)).toBe(START + 5 * HOUR);
  expect(resetAt({ ...u, scoped: { label: "Opus", percent: 100 } }, START)).toBe(START + 9 * HOUR);
  expect(resetAt({ fiveHour: 99, resets: { fiveHour: START + HOUR } }, START)).toBeUndefined();
  expect(resetAt({ fiveHour: 100 }, START)).toBeUndefined();
  expect(resetAt({ fiveHour: 100, weekly: 100, resets: { fiveHour: START + HOUR } }, START)).toBeUndefined();
  expect(resetAt(full(START - 1), START)).toBeUndefined();
});

test("리셋 1분 뒤에 재개한다", async () => {
  const t = setup();
  await t.start();
  await t.scheduled();
  expect(await t.get()).toMatchObject({ status: "paused", pauseReason: "사용량 한도", resumeAt: START + HOUR + RESUME_AFTER_MS });
  await t.advance(HOUR + RESUME_AFTER_MS - 1);
  expect((await t.get()).status).toBe("paused");
  await t.advance(1);
  await t.settle("done");
  expect((await t.get()).resumeAt).toBeUndefined();
});

test("판단 중에 걸린 한도도 재개한다", async () => {
  const t = setup();
  let first = true;
  const runner = new GoalRunner(new GoalStore(), async () => {
    if (first) {
      first = false;
      throw new Error("사용량 한도");
    }
    return { decision: done, costUsd: 0 };
  }, t.host, t.clock.now, undefined, t.clock);
  await runner.start({ text: "목표", workspaceId: "/w", chatId: "main", cwd: "/w" });
  const get = async () => (await runner.list("/w"))[0]!;
  await until(async () => (await get()).resumeAt !== undefined);
  await t.advance(HOUR + RESUME_AFTER_MS);
  await until(async () => (await get()).status === "done");
  expect(t.asked).toEqual(["judge"]);
});

test("재개해서 또 걸리면 새 시각으로 다시 건다", async () => {
  const t = setup({ usage: [full(), full(START + 6 * HOUR)], turns: [limit, limit] });
  await t.start();
  await t.scheduled();
  await t.advance(HOUR + RESUME_AFTER_MS);
  await until(async () => (await t.get()).resumeAt === START + 6 * HOUR + RESUME_AFTER_MS);
});

test("리셋 시각을 알 수 없으면 한 번만 더 묻고 멈춘 채 둔다", async () => {
  const t = setup({ usage: [{ fiveHour: 100 }] });
  await t.start();
  await t.settle("paused");
  await t.advance(RECHECK_MS);
  await t.advance(24 * HOUR);
  expect(await t.get()).toMatchObject({ status: "paused", pauseReason: "사용량 한도" });
  expect([(await t.get()).resumeAt, t.asked.length, t.timers.size]).toEqual([undefined, 2, 0]);
});

test("조회값이 늦으면 다시 물어 건다", async () => {
  const t = setup({ usage: [{ fiveHour: 97, resets: { fiveHour: START + HOUR } }, full()] });
  await t.start();
  await t.settle("paused");
  await t.advance(RECHECK_MS);
  await t.scheduled();
});

test("조회할 수 없으면(API 키·다른 에이전트) 다시 묻지 않는다", async () => {
  const t = setup({ usage: [null] });
  await t.start();
  await t.settle("paused");
  await t.advance(24 * HOUR);
  expect([t.asked.length, t.timers.size]).toEqual([1, 0]);
});

test("일시정지·중단·closeAll·개입·채팅 닫힘은 예약을 취소한다", async () => {
  const cancels: Array<[string, (t: ReturnType<typeof setup>, id: string) => Promise<void>, Partial<Goal>]> = [
    ["pause", (t, id) => t.runner.pause(id, "일시정지"), { status: "paused", pauseReason: "일시정지" }],
    ["stop", (t, id) => t.runner.stop(id), { status: "stopped" }],
    ["closeAll", (t) => t.runner.closeAll("연결 끊김"), { status: "paused", pauseReason: "사용량 한도" }],
    ["intervene", (t) => t.runner.intervene("/w", "main", "잠깐"), { status: "paused", pauseReason: "사용자 개입" }],
    ["halt", (t) => t.runner.halt("/w", "main", "사용자 중단"), { status: "paused", pauseReason: "사용자 중단" }],
  ];
  for (const [, cancel, expected] of cancels) {
    const t = setup();
    const { id } = await t.start();
    await t.scheduled();
    await cancel(t, id);
    await t.advance(2 * HOUR);
    expect(await t.get()).toMatchObject(expected);
    expect([(await t.get()).resumeAt, t.timers.size]).toEqual([undefined, 0]);
  }
});

test("시각을 알아내는 중에 개입해도 예약하지 않는다", async () => {
  const t = setup();
  let release!: (u: UsageLimits) => void;
  let asked = false;
  t.host.usage = () => ((asked = true), new Promise((r) => (release = r)));
  await t.start();
  await until(() => asked);
  await t.runner.intervene("/w", "main", "잠깐");
  release(full());
  await rest();
  expect([(await t.get()).resumeAt, t.timers.size]).toEqual([undefined, 0]);
});

test("다른 창에서 일시정지해 예정 시각이 지워지면 재개하지 않는다", async () => {
  const t = setup();
  const { id } = await t.start();
  await t.scheduled();
  await new GoalRunner(t.store, async () => ({ costUsd: 0 }), t.host).pause(id, "일시정지");
  await t.advance(2 * HOUR);
  expect(await t.get()).toMatchObject({ status: "paused", pauseReason: "일시정지" });
});

test("사용량 조회가 실패하면 예약하지 않고 멈춘 채 둔다", async () => {
  const t = setup();
  let asked = 0;
  t.host.usage = async () => {
    asked++;
    throw new Error("조회 실패");
  };
  await t.start();
  await t.settle("paused");
  await t.advance(24 * HOUR);
  expect(await t.get()).toMatchObject({ status: "paused", pauseReason: "사용량 한도" });
  expect([(await t.get()).resumeAt, asked, t.timers.size]).toEqual([undefined, 1, 0]);
});

test("리셋 시각이 이미 지났으면 한 번만 더 묻고 반복하지 않는다", async () => {
  const t = setup({ usage: [full(START - 1)] });
  await t.start();
  await t.settle("paused");
  await t.advance(RECHECK_MS);
  await t.advance(24 * HOUR);
  expect([(await t.get()).status, (await t.get()).resumeAt, t.asked.length, t.timers.size]).toEqual(["paused", undefined, 2, 0]);
});

test("재개해서 또 걸렸는데 시각이 그대로(지남)면 다시 예약하지 않는다", async () => {
  const t = setup({ usage: [full()], turns: [limit, limit, limit] });
  await t.start();
  await t.scheduled();
  await t.advance(HOUR + RESUME_AFTER_MS);
  await t.advance(24 * HOUR);
  // 처음 한 번, 재개 뒤 한 번과 그 재확인. 작업 턴은 두 번만 돌았다.
  expect([(await t.get()).step, t.asked.length, t.timers.size]).toEqual([2, 3, 0]);
  expect(await t.get()).toMatchObject({ status: "paused", pauseReason: "사용량 한도" });
});

test("시각을 알아내는 중에 closeAll하면 뒤늦은 답으로 예약하지 않는다", async () => {
  const t = setup();
  let release!: (u: UsageLimits) => void;
  let asked = false;
  t.host.usage = () => ((asked = true), new Promise((r) => (release = r)));
  await t.start();
  await until(() => asked);
  await t.settle("paused");
  await t.runner.closeAll("연결 끊김");
  release(full());
  await rest();
  expect([(await t.get()).resumeAt, t.timers.size]).toEqual([undefined, 0]);
});

test("자동 재개: 목표의 비용 상한에 닿았으면 지시 없이 멈춘다", async () => {
  const t = setup({ turns: [{ reply: "", error: "limit", costUsd: 1 }] });
  await t.start({ maxUsd: 0.5 });
  await t.scheduled();
  await t.advance(2 * HOUR);
  await until(async () => (await t.get()).pauseReason === "비용 상한");
  expect([(await t.get()).status, (await t.get()).step]).toEqual(["paused", 1]);
});

test("자동 재개: 하루 비용 상한에 막히면 이유를 남기고 멈춘다", async () => {
  const limits = new GoalLimits(undefined);
  await limits.setSettings({ maxConcurrent: 3, dailyUsd: 10 });
  const t = setup({ limits });
  await t.start();
  await t.scheduled();
  await limits.spend(10);
  await t.advance(2 * HOUR);
  await until(async () => !!(await t.get()).pauseReason?.startsWith("자동 재개하지 못했습니다:"));
  expect((await t.get()).pauseReason).toContain("하루");
  expect([(await t.get()).status, (await t.get()).resumeAt, (await t.get()).step]).toEqual(["paused", undefined, 1]);
});

test("자동 재개: 같은 폴더에서 다른 목표가 돌면 이유를 남기고 멈춘다", async () => {
  const limits = new GoalLimits(undefined);
  await limits.setSettings({ maxConcurrent: 3, dailyUsd: 10 });
  const t = setup({ limits });
  await t.start();
  await t.scheduled();
  // 비서의 목표가 같은 폴더에서 끝나지 않는 턴을 돈다.
  t.host.instruct = () => new Promise<TurnResult>(() => {});
  await t.start({ chatId: "chief-1" });
  await until(async () => (await t.runner.list("/w"))[1]?.status === "running");
  await t.advance(2 * HOUR);
  await until(async () => !!(await t.get()).pauseReason?.startsWith("자동 재개하지 못했습니다:"));
  expect((await t.get()).pauseReason).toContain("이 폴더에서 이미 도는 목표");
  expect((await t.get()).status).toBe("paused");
});

test("앱을 다시 켜면 예정 시각을 지워 읽는다", async () => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(`${tmpdir()}/limit-`);
  await writeFile(`${dir}/goals.json`, JSON.stringify([{ id: "g", status: "paused", pauseReason: "사용량 한도", resumeAt: START }]));
  await writeFile(`${dir}/squads.json`, JSON.stringify([{ id: "s", status: "paused", resumeAt: START, tasks: [] }]));
  expect((await new GoalStore(`${dir}/goals.json`).all())[0]).not.toHaveProperty("resumeAt");
  expect((await new SquadStore(`${dir}/squads.json`).all())[0]).not.toHaveProperty("resumeAt");
  await rm(dir, { recursive: true, force: true });
});

/** 분업: 하위 작업의 목표는 진짜 GoalRunner가 돌린다. */
function squadSetup(o: { turns?: TurnResult[]; synth?: Array<"limit" | "ok"> } = {}) {
  const t = setup({ turns: o.turns ?? [] });
  const synths = o.synth ?? ["ok"];
  const resumed: string[] = [];
  const synth: Synth = async () => {
    if (synths.shift() === "limit") throw new Error("사용량 한도");
    return { verdict: { achieved: true, summary: "됨" }, costUsd: 0 };
  };
  let squads!: SquadRunner;
  const runner = new GoalRunner(t.store, async (i) => ({ decision: i.goal.step === 0 ? go : done, costUsd: 0 }), { ...t.host, changed: (g) => void squads.goalChanged(g) }, t.clock.now, undefined, t.clock);
  const host: SquadHost = {
    openTask: async (_s, task) => ({ chatId: task.name, cwd: `/w/${task.name}` }),
    startGoal: (s, task, at) => runner.start({ text: task.text, workspaceId: s.workspaceId, ...at }),
    resumeGoal: async (g) => (resumed.push(g.id), runner.resume(g.id)),
    pauseGoal: (id) => runner.pause(id, "분업 일시정지"),
    stopGoal: (id) => runner.stop(id),
    goal: (id) => runner.find(id).catch(() => undefined),
    takenNames: async () => [],
    diffStat: async () => "",
    changed: () => {},
    usage: async () => full(),
  };
  squads = new SquadRunner(new SquadStore(), async () => ({ tasks: [{ name: "one", text: "첫째" }], costUsd: 0 }), synth, host, t.clock.now, t.clock);
  const get = async () => (await squads.list("/w"))[0]!;
  const settle = (status: Squad["status"]) => until(async () => (await get()).status === status);
  const approve = async () => {
    const { id } = await squads.plan({ workspaceId: "/w", cwd: "/w", text: "일" });
    await settle("awaiting-approval");
    await squads.approve(id, [{ name: "one", text: "첫째" }]);
    return id;
  };
  return { ...t, runner, squads, get, settle, approve, resumed };
}

test("분업 하위 작업도 자동 재개되고 분업 상태가 따라간다", async () => {
  const t = squadSetup({ turns: [limit] });
  await t.approve();
  await until(async () => (await t.runner.list("/w"))[0]?.resumeAt !== undefined);
  expect((await t.get()).tasks[0]!.status).toBe("paused");
  await t.advance(2 * HOUR);
  await t.settle("done");
});

test("분업을 일시정지하면 한도로 멈춘 하위 작업의 예약도 취소한다", async () => {
  const t = squadSetup({ turns: [limit] });
  const id = await t.approve();
  await until(async () => (await t.runner.list("/w"))[0]?.resumeAt !== undefined);
  await t.squads.pause(id);
  await t.advance(2 * HOUR);
  expect((await t.runner.list("/w"))[0]).toMatchObject({ status: "paused", pauseReason: "분업 일시정지" });
  expect(t.timers.size).toBe(0);
});

test("종합 판단이 한도에 걸리면 리셋 뒤에 다시 판단한다", async () => {
  const t = squadSetup({ synth: ["limit", "ok"] });
  await t.approve();
  await until(async () => (await t.get()).resumeAt !== undefined);
  expect(await t.get()).toMatchObject({ status: "paused", pauseReason: "사용량 한도" });
  await t.advance(2 * HOUR);
  await t.settle("done");
  expect((await t.get()).resumeAt).toBeUndefined();
});

test("종합 판단 예약은 일시정지·중단·closeAll로 취소된다", async () => {
  for (const [cancel, status] of [["pause", "paused"], ["stop", "stopped"], ["closeAll", "paused"]] as const) {
    const t = squadSetup({ synth: ["limit", "ok"] });
    const id = await t.approve();
    await until(async () => (await t.get()).resumeAt !== undefined);
    await (cancel === "closeAll" ? t.squads.closeAll() : t.squads[cancel](id));
    await t.advance(2 * HOUR);
    expect((await t.get()).status).toBe(status);
    expect([(await t.get()).resumeAt, t.timers.size]).toEqual([undefined, 0]);
  }
});
