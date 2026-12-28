import { expect, test } from "bun:test";
import type { Goal, Squad } from "../../shared/protocol";
import { MAX_PARALLEL, type Planner, type SquadHost, SquadRunner, type Synth } from "./squad";
import { SquadStore } from "./store";

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 300 && !cond(); i++) await Bun.sleep(1);
  expect(cond()).toBe(true);
};

const mkGoal = (id: string, chatId: string, over: Partial<Goal> = {}): Goal => ({ id, workspaceId: "/w", chatId, cwd: `/wt/${chatId}`, text: "t", autonomy: "ask-user", model: "sonnet", step: 0, maxSteps: 30, costUsd: 0, status: "deciding", log: [], createdAt: 1, updatedAt: 1, ...over });

/** 하위 목표는 finish(name, status)를 부를 때까지 돈다. */
function setup(opts: { plan?: { name: string; text: string }[]; verdict?: { achieved: boolean; summary: string } | null; taken?: string[]; hold?: { open?: Promise<void>; start?: Promise<void> } } = {}) {
  const store = new SquadStore();
  const goals = new Map<string, Goal>();
  const started: { name: string; maxUsd?: number; text: string }[] = [];
  const opened: string[] = [];
  const paused: string[] = [];
  const stopped: string[] = [];
  const resumed: string[] = [];
  const updates: Squad[] = [];
  let synthCalls = 0;
  const planner: Planner = async () => ({ tasks: opts.plan ?? [{ name: "a", text: "A" }], costUsd: 0.2 });
  const synth: Synth = async () => {
    synthCalls++;
    return { verdict: opts.verdict === null ? undefined : (opts.verdict ?? { achieved: true, summary: "다 됨" }), costUsd: 0.3 };
  };
  let runner!: SquadRunner;
  const host: SquadHost = {
    openTask: async (_s, t) => {
      opened.push(t.name);
      await opts.hold?.open;
      return { chatId: `sq-${t.name}`, cwd: `/wt/${t.name}` };
    },
    startGoal: async (_s, t, at, maxUsd) => {
      started.push({ name: t.name, maxUsd, text: t.text });
      await opts.hold?.start;
      const g = mkGoal(`g-${t.name}`, at.chatId);
      goals.set(g.id, g);
      return structuredClone(g);
    },
    resumeGoal: async (g) => {
      resumed.push(g.id);
      await set(g.id, "deciding");
    },
    pauseGoal: async (id) => {
      paused.push(id);
      await set(id, "paused");
    },
    stopGoal: async (id) => {
      stopped.push(id);
      await set(id, "stopped");
    },
    goal: async (id) => structuredClone(goals.get(id)),
    takenNames: async () => opts.taken ?? [],
    diffStat: async () => "",
    changed: (s) => updates.push(structuredClone(s)),
  };
  const set = async (id: string, status: Goal["status"], costUsd?: number) => {
    const g = goals.get(id)!;
    g.status = status;
    if (costUsd !== undefined) g.costUsd = costUsd;
    await runner.goalChanged(structuredClone(g));
  };
  runner = new SquadRunner(store, planner, synth, host);
  const last = () => updates.at(-1)!;
  const running = () => [...goals.values()].filter((g) => g.status === "deciding" || g.status === "running").length;
  const plan = async (text = "큰 목표", maxUsd?: number) => {
    const s = await runner.plan({ workspaceId: "/w", cwd: "/w", text, maxUsd });
    await until(() => last().status !== "planning");
    return s.id;
  };
  return { runner, store, goals, started, opened, paused, stopped, resumed, updates, last, running, plan, set, finish: (name: string, status: Goal["status"] = "done") => set(`g-${name}`, status), synthCalls: () => synthCalls };
}

const five = ["a", "b", "c", "d", "e"].map((n) => ({ name: n, text: n.toUpperCase() }));

test("나누기는 목록만 만들고, 승인 전에는 채팅도 목표도 만들지 않는다", async () => {
  const t = setup({ plan: five });
  const id = await t.plan();
  expect(t.last()).toMatchObject({ status: "awaiting-approval", costUsd: 0.2 });
  expect(t.last().tasks.map((x) => x.name)).toEqual(["a", "b", "c", "d", "e"]);
  expect(t.opened).toEqual([]);
  expect(t.started).toEqual([]);
  await t.runner.approve(id, five);
  await until(() => t.started.length === MAX_PARALLEL);
});

test("동시에 도는 하위 작업은 3개를 넘지 않고, 하나가 끝나면 다음이 시작된다", async () => {
  const t = setup({ plan: five });
  const id = await t.plan();
  // 저장된 상한이 커도 서버가 3으로 자른다.
  (await t.store.all())[0]!.maxParallel = 10;
  await t.runner.approve(id, five);
  await until(() => t.started.length === 3);
  await Bun.sleep(5);
  expect(t.started.map((x) => x.name)).toEqual(["a", "b", "c"]);
  expect(t.running()).toBe(3);
  await t.finish("b");
  await until(() => t.started.length === 4);
  expect(t.running()).toBeLessThanOrEqual(3);
  expect(t.started[3]!.name).toBe("d");
});

test("일시정지된 하위 작업도 슬롯을 차지한다", async () => {
  const t = setup({ plan: five });
  const id = await t.plan();
  await t.runner.approve(id, five);
  await until(() => t.started.length === 3);
  await t.set("g-a", "paused");
  // b가 끝나 빈 슬롯은 하나뿐이다(a는 일시정지로 차지, c는 도는 중).
  await t.finish("b");
  await until(() => t.started.length === 4);
  await Bun.sleep(5);
  expect(t.started.length).toBe(4);
});

test("하나가 실패해도 나머지는 끝까지 돌고, 결과는 partial", async () => {
  const t = setup({ plan: five.slice(0, 3) });
  const id = await t.plan();
  await t.runner.approve(id, five.slice(0, 3));
  await until(() => t.started.length === 3);
  await t.finish("a", "failed");
  expect(t.last().status).toBe("running");
  await t.finish("b");
  await t.finish("c");
  await until(() => t.last().status === "partial");
  expect(t.synthCalls()).toBe(1);
  expect(t.last().tasks.map((x) => x.status)).toEqual(["failed", "done", "done"]);
});

test("모두 끝나면 종합 판단이 한 번 불리고 done, 비용은 플래너+종합", async () => {
  const t = setup({ plan: five.slice(0, 2) });
  const id = await t.plan();
  await t.runner.approve(id, five.slice(0, 2));
  await until(() => t.started.length === 2);
  await t.finish("a");
  await t.finish("b");
  await until(() => t.last().status === "done");
  expect(t.synthCalls()).toBe(1);
  expect(t.last()).toMatchObject({ verdict: "다 됨" });
  expect(t.last().costUsd).toBeCloseTo(0.5);
});

test("종합이 결정을 못 내면 paused, 재개하면 다시 판단한다", async () => {
  const t = setup({ plan: five.slice(0, 1), verdict: null });
  const id = await t.plan();
  await t.runner.approve(id, five.slice(0, 1));
  await until(() => t.started.length === 1);
  await t.finish("a");
  await until(() => t.last().status === "paused");
  await t.runner.resume(id);
  await until(() => t.synthCalls() === 2);
});

test("비용 상한은 하위 작업 수로 나눠 각 목표에 넣고, 하위 목표에 전체 목표를 함께 알린다", async () => {
  const t = setup({ plan: five.slice(0, 2) });
  const id = await t.plan("큰 목표", 4);
  await t.runner.approve(id, five.slice(0, 2));
  await until(() => t.started.length === 2);
  // 전체 $4에서 나누는 데 쓴 $0.2를 뺀 뒤 둘로 나눈다.
  expect(t.started.map((x) => x.maxUsd)).toEqual([1.9, 1.9]);
  expect(t.started[0]!.text).toContain("A");
  expect(t.started[0]!.text).toContain("큰 목표");
});

test("잘못된 이름·중복·이미 있는 worktree·빈 목록은 승인하지 않는다", async () => {
  const t = setup({ plan: five.slice(0, 1), taken: ["used"] });
  const id = await t.plan();
  await expect(t.runner.approve(id, [])).rejects.toThrow();
  await expect(t.runner.approve(id, [{ name: "Bad Name", text: "x" }])).rejects.toThrow("이름");
  await expect(t.runner.approve(id, [{ name: "a", text: "x" }, { name: "a", text: "y" }])).rejects.toThrow("겹");
  await expect(t.runner.approve(id, [{ name: "used", text: "x" }])).rejects.toThrow("이미");
  await expect(t.runner.approve(id, [{ name: "ok", text: " " }])).rejects.toThrow();
  expect(t.started).toEqual([]);
  expect(t.last().status).toBe("awaiting-approval");
});

test("플래너가 준 이름은 worktree 이름 규칙에 맞게 고친다", async () => {
  const t = setup({ plan: [{ name: "Add Tests!", text: "x" }, { name: "add-tests", text: "y" }, { name: "", text: "z" }] });
  await t.plan();
  expect(t.last().tasks.map((x) => x.name)).toEqual(["add-tests", "add-tests-2", "task-3"]);
});

test("일시정지는 도는 하위 목표를 멈추고 새로 시작하지 않으며, 재개하면 이어 간다", async () => {
  const t = setup({ plan: five });
  const id = await t.plan();
  await t.runner.approve(id, five);
  await until(() => t.started.length === 3);
  await t.runner.pause(id);
  expect(t.paused.sort()).toEqual(["g-a", "g-b", "g-c"]);
  expect(t.last().status).toBe("paused");
  await t.finish("a");
  await Bun.sleep(5);
  expect(t.started.length).toBe(3);
  await t.runner.resume(id);
  expect(t.resumed.sort()).toEqual(["g-b", "g-c"]);
  await until(() => t.started.length === 4);
});

test("중단은 도는 하위 목표를 멈추고 대기 작업은 시작하지 않는다", async () => {
  const t = setup({ plan: five });
  const id = await t.plan();
  await t.runner.approve(id, five);
  await until(() => t.started.length === 3);
  await t.runner.stop(id);
  expect(t.stopped.sort()).toEqual(["g-a", "g-b", "g-c"]);
  expect(t.last().status).toBe("stopped");
  expect(t.last().tasks.map((x) => x.status)).toEqual(["stopped", "stopped", "stopped", "stopped", "stopped"]);
  expect(t.synthCalls()).toBe(0);
});

/** 하위 작업 하나를 승인하고, 채팅 열기나 목표 시작 단계에서 멈춰 둔다. release()로 풀어 준다. */
async function held(step: "open" | "start") {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const t = setup({ plan: [{ name: "a", text: "A" }], hold: { [step]: gate } });
  const id = await t.plan();
  await t.runner.approve(id, [{ name: "a", text: "A" }]);
  await until(() => (step === "open" ? t.opened.length : t.started.length) === 1);
  return { ...t, id, release };
}

test("채팅을 여는 사이 중단하면 하위 목표를 시작하지 않는다", async () => {
  const t = await held("open");
  await t.runner.stop(t.id);
  t.release();
  await Bun.sleep(5);
  expect(t.started).toEqual([]);
  expect(t.last().tasks[0]!.status).toBe("stopped");
});

test("목표를 시작하는 사이 중단하면 막 시작한 하위 목표도 멈춘다", async () => {
  const t = await held("start");
  await t.runner.stop(t.id);
  t.release();
  await until(() => t.stopped.length === 1);
  expect(t.running()).toBe(0);
  expect(t.last().tasks[0]!.status).toBe("stopped");
});

test("채팅을 여는 사이 일시정지하면 시작하지 않고, 재개하면 처음부터 시작한다", async () => {
  const t = await held("open");
  await t.runner.pause(t.id);
  t.release();
  await Bun.sleep(5);
  expect(t.started).toEqual([]);
  expect(t.last().tasks[0]!.status).toBe("paused");
  await t.runner.resume(t.id);
  await until(() => t.started.length === 1);
});

test("목표를 시작하는 사이 일시정지하면 막 시작한 하위 목표도 멈추고, 재개하면 이어 간다", async () => {
  const t = await held("start");
  await t.runner.pause(t.id);
  t.release();
  await until(() => t.paused.length === 1);
  expect(t.running()).toBe(0);
  expect(t.last().tasks[0]!.status).toBe("paused");
  await t.runner.resume(t.id);
  expect(t.resumed).toEqual(["g-a"]);
  expect(t.started.length).toBe(1);
});

test("앱 재시작 뒤 재개하면 끝나지 않은 하위 작업만 다시 돈다", async () => {
  const t = setup({ plan: five.slice(0, 3) });
  const id = await t.plan();
  await t.runner.approve(id, five.slice(0, 3));
  await until(() => t.started.length === 3);
  await t.finish("a");
  // 재시작: 하위 목표는 GoalStore가 paused로 읽고, 분업은 SquadStore가 paused로 읽는다.
  for (const g of t.goals.values()) if (g.status !== "done") g.status = "paused";
  const s = (await t.store.all())[0]!;
  s.status = "paused";
  for (const task of s.tasks) if (task.status === "running") task.status = "paused";
  await t.runner.resume(id);
  expect(t.resumed.sort()).toEqual(["g-b", "g-c"]);
  expect(t.started.length).toBe(3);
});

test("플래너·종합 판단의 금액을 모르면 분업 id와 비용 상한으로 알린다", async () => {
  const told: [string, number | undefined][] = [];
  const t = setup({ plan: [{ name: "a", text: "A" }] });
  const host = (t.runner as unknown as { host: SquadHost }).host;
  host.spentUnknown = (id, maxUsd) => told.push([id, maxUsd]);
  const planner: Planner = async () => ({ tasks: [{ name: "a", text: "A" }], costUsd: 0, costUnknown: true });
  const synth: Synth = async () => {
    throw Object.assign(new Error("x"), { costUsd: 0, costUnknown: true });
  };
  const runner = new SquadRunner(new SquadStore(), planner, synth, { ...host, openTask: async () => ({ chatId: "c", cwd: "/wt" }), startGoal: async () => mkGoal("g", "c"), goal: async () => mkGoal("g", "c", { status: "done" }) });
  const s = await runner.plan({ workspaceId: "/w", cwd: "/w", text: "목표", maxUsd: 9 });
  await until(() => told.length === 1);
  expect(told[0]).toEqual([s.id, 9]);
  await Bun.sleep(5);
  await runner.approve(s.id, [{ name: "a", text: "A" }]);
  await until(() => told.length === 2);
  expect(told[1]).toEqual([s.id, 9]);
});
