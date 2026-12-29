import { afterEach, beforeEach, expect, test } from "bun:test";
import { access, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, ServerMsg, Squad } from "../../shared/protocol";
import { GoalLimits } from "../chief/limits";
import { Connection, type ConnectionDeps } from "../connection";
import { GoalStore, SquadStore } from "./store";

// 분업 비용 상한: 남은 금액보다 크면 나누기 전·승인할 때 막고, worktree를 만들지 않는다.
let tmp: string;
let repo: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "squadb-")));
  repo = path.join(tmp, "repo");
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: repo });
  Bun.spawnSync(["mkdir", "-p", repo]);
  git("init", "-q");
  await writeFile(path.join(repo, "a.txt"), "a\n");
  git("add", ".");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 1000 && !cond(); i++) await Bun.sleep(2);
  expect(cond()).toBe(true);
};

async function setup() {
  const sent: ServerMsg[] = [];
  const cwds: string[] = [];
  let planned = 0;
  /** 작업 턴 하나의 비용. before는 턴이 끝나(비용이 잡혀) 버리기 전에 기다린다. */
  const turn = { cost: 0.25, before: async () => {} };
  const limits = new GoalLimits();
  await limits.setSettings({ maxConcurrent: 3, dailyUsd: 50 });
  await limits.spend(11.33);
  const goals = new GoalStore();
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: (o) => {
        cwds.push(o.cwd);
        return {
          async *send(): AsyncGenerator<ChatEvent> {
            yield { type: "text", text: "했습니다" };
            await turn.before();
            yield { type: "done", costUsd: turn.cost };
          },
          interrupt: async () => {},
          close: async () => {},
        };
      },
    },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    goals,
    squads: new SquadStore(),
    limits,
    judge: async (i) => ({ decision: i.goal.step === 0 ? { action: "instruct", text: "해", note: "n" } : { action: "done", evidence: "e", note: "n" }, costUsd: 0 }),
    planner: async () => {
      planned++;
      return { tasks: [{ name: "one", text: "첫째" }, { name: "two", text: "둘째" }], costUsd: 0.2 };
    },
    synth: async () => ({ verdict: { achieved: true, summary: "둘 다 됨" }, costUsd: 0 }),
    chatDir: path.join(tmp, "chats"),
    worktreeRoot: path.join(tmp, "wt"),
  };
  const c = new Connection((m) => sent.push(m), deps);
  await c.handle({ type: "workspace.open", dir: repo });
  const squad = (): Squad | undefined => sent.flatMap((m) => (m.type === "squad.update" ? [m.squad] : [])).at(-1);
  const error = () => sent.flatMap((m) => (m.type === "error" ? [m.message] : [])).at(-1);
  const plan = async (maxUsd?: number) => {
    await c.handle({ type: "squad.plan", workspaceId: repo, text: "두 가지 하기", maxUsd });
    await until(() => squad()?.status === "awaiting-approval");
  };
  const approve = (maxUsd?: number) => c.handle({ type: "squad.approve", squadId: squad()!.id, tasks: squad()!.tasks.map(({ name, text }) => ({ name, text })), ...(maxUsd === undefined ? {} : { maxUsd }) });
  const worktrees = () => readdir(path.join(tmp, "wt", "repo")).catch(() => [] as string[]);
  const goalsSeen = () => sent.flatMap((m) => (m.type === "goal.update" ? [m.goal] : []));
  return { c, sent, cwds, limits, goals, turn, squad, error, plan, approve, worktrees, goalsSeen, planned: () => planned };
}

test("남은 금액보다 큰 분업은 나누기 전에 막힌다", async () => {
  const t = await setup();
  await t.c.handle({ type: "squad.plan", workspaceId: repo, text: "두 가지 하기", maxUsd: 50 });
  expect(t.error()).toContain("남은 금액($38.67)");
  expect(t.planned()).toBe(0);
  expect(t.squad()).toBeUndefined();
});

test("limits 응답은 도는 목표가 잡아 둔 금액을 뺀 남은 금액을 준다", async () => {
  const t = await setup();
  await t.goals.put({ id: "g", workspaceId: "/x", chatId: "c", cwd: "/x", text: "t", autonomy: "ask-user", model: "sonnet", step: 0, maxSteps: 30, costUsd: 1, maxUsd: 9, status: "running", log: [], createdAt: 1, updatedAt: 1 });
  await t.c.handle({ type: "limits.get" });
  const m = t.sent.at(-1) as Extract<ServerMsg, { type: "limits" }>;
  expect(m.leftUsd).toBeCloseTo(30.67, 6);
});

test("승인할 때 막히면 worktree와 채팅을 만들지 않고 승인 대기로 두며, 상한을 낮추면 시작한다", async () => {
  const t = await setup();
  await t.plan(30);
  await t.limits.spend(20);
  await t.approve();
  expect(t.error()).toContain("남은 금액($18.47)");
  expect(t.squad()).toMatchObject({ status: "awaiting-approval", maxUsd: 30 });
  expect(await t.worktrees()).toEqual([]);
  expect(t.cwds).toEqual([]);
  await t.approve(18.6);
  await until(() => t.squad()?.status === "done");
  expect(t.squad()!.maxUsd).toBe(18.6);
  // 전체 상한에서 나누는 데 쓴 $0.2를 뺀 뒤 둘로 나눈다.
  expect(new Set(t.goalsSeen().map((g) => g.maxUsd))).toEqual(new Set([9.2]));
});

test("동시 목표 수가 다 찼으면 승인할 때 막고 worktree를 만들지 않는다", async () => {
  const t = await setup();
  await t.plan();
  await t.limits.setSettings({ maxConcurrent: 1, dailyUsd: 50 });
  await t.goals.put({ id: "g", workspaceId: "/x", chatId: "c", cwd: "/x", text: "t", autonomy: "ask-user", model: "sonnet", step: 0, maxSteps: 30, costUsd: 0, maxUsd: 1, status: "running", log: [], createdAt: 1, updatedAt: 1 });
  await t.approve();
  expect(t.error()).toContain("동시에 도는 목표가 상한(1개)");
  expect(t.squad()!.status).toBe("awaiting-approval");
  expect(await t.worktrees()).toEqual([]);
});

test("남은 자리보다 많은 하위 작업은 worktree를 만들지 않고 일시정지하며, 재개하면 그때 만든다", async () => {
  const t = await setup();
  await t.limits.setSettings({ maxConcurrent: 1, dailyUsd: 50 });
  await t.plan(10);
  await t.approve();
  await until(() => !!t.squad()?.tasks.some((x) => x.status === "paused") && !!t.squad()?.tasks.some((x) => x.status === "done"));
  expect(await t.worktrees()).toEqual(["one"]);
  expect(t.squad()!.tasks[1]!.error).toContain("재개");
  await t.c.handle({ type: "squad.resume", squadId: t.squad()!.id });
  await until(() => t.squad()?.status === "done");
  expect((await t.worktrees()).sort()).toEqual(["one", "two"]);
});

test("하루 상한에 막혀 일시정지한 작업은 할 일을 알리고, 상한을 올려 재개하면 같은 worktree를 쓴다", async () => {
  const t = await setup();
  t.turn.cost = 40;
  // 두 목표가 다 생긴 뒤에 비용이 잡혀야 한다. 먼저 잡히면 둘째는 목표 없이 일시정지해 아래 cwd 비교가 달라진다.
  t.turn.before = async () => {
    while ((await t.goals.all()).length < 2) await Bun.sleep(2);
  };
  await t.plan();
  // 첫 판단이 지시를 내린 뒤 작업 턴 비용으로 하루 상한을 넘는다. 다음 턴 경계에서 멈춘다.
  await t.approve();
  await until(() => t.squad()?.tasks.every((x) => x.status === "paused") === true);
  const paused = await t.goals.all();
  expect(paused[0]!.pauseReason).toContain("하루 상한을 올린 뒤 재개를 누르세요");
  const before = (await t.worktrees()).sort();
  expect(before).toEqual(["one", "two"]);
  for (const name of before) await access(path.join(tmp, "wt", "repo", name, "a.txt"));
  t.turn.cost = 0;
  await t.limits.setSettings({ maxConcurrent: 3, dailyUsd: 500 });
  await t.c.handle({ type: "squad.resume", squadId: t.squad()!.id });
  await until(() => t.squad()?.status === "done");
  expect((await t.worktrees()).sort()).toEqual(before);
  expect((await t.goals.all()).map((g) => g.cwd).sort()).toEqual(paused.map((g) => g.cwd).sort());
});
