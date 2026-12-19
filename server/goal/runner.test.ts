import { expect, test } from "bun:test";
import type { Goal } from "../../shared/protocol";
import type { Decision, Judge, JudgeInput } from "./judge";
import { GoalRunner, type GoalHost, type TurnResult } from "./runner";
import { GoalStore } from "./store";

const note = "n";
const go = (text = "해"): Decision => ({ action: "instruct", text, note });
const done: Decision = { action: "done", evidence: "e", note };
const until = async (cond: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 200 && !(await cond()); i++) await Bun.sleep(1);
};

function setup(decisions: Array<Decision | undefined | Promise<Decision>>, turns: TurnResult[] = []) {
  const inputs: JudgeInput[] = [];
  const sent: string[] = [];
  const judge: Judge = async (i) => {
    inputs.push(i);
    return { decision: await decisions.shift(), costUsd: 0.1 };
  };
  const host: GoalHost = {
    instruct: async (_g, text) => (sent.push(text), turns.shift() ?? { reply: "ok" }),
    diffStat: async () => "",
    changed: () => {},
  };
  const runner = new GoalRunner(new GoalStore(), judge, host);
  const start = (over = {}) => runner.start({ text: "목표", workspaceId: "/w", chatId: "main", cwd: "/w", ...over });
  const get = async () => (await runner.list("/w"))[0]!;
  const settle = (status: string) => until(async () => (await get()).status === status);
  return { runner, start, get, settle, inputs, sent, host };
}

test("instruct, instruct, done", async () => {
  const t = setup([go("1"), go("2"), done]);
  await t.start();
  await t.settle("done");
  expect(t.sent).toEqual(["1", "2"]);
  const g = await t.get();
  expect([g.step, g.log.length, g.status]).toEqual([2, 3, "done"]);
  expect(g.costUsd).toBeCloseTo(0.3);
});

test("ask_user 뒤 답하면 다음 판단에 들어간다", async () => {
  const t = setup([{ action: "ask_user", question: "A? B?", note }, done]);
  const { id } = await t.start();
  await t.settle("waiting-user");
  expect((await t.get()).question).toBe("A? B?");
  await t.runner.reply(id, "A로");
  await t.settle("done");
  expect(t.inputs[1]!.userNotes.join()).toContain("A로");
});

test("지시 상한과 비용 상한에서 멈춘다", async () => {
  const a = setup([go(), done]);
  await a.start({ maxSteps: 1 });
  await a.settle("paused");
  expect([(await a.get()).pauseReason, a.inputs.length]).toEqual(["지시 상한", 1]);
  const b = setup([go(), done], [{ reply: "r", costUsd: 2 }]);
  await b.start({ maxUsd: 1 });
  await b.settle("paused");
  expect((await b.get()).pauseReason).toBe("비용 상한");
});

test("실패 3번 연속이면 failed, 중간에 성공하면 다시 센다", async () => {
  const f: TurnResult = { reply: "", error: "failed" };
  const t = setup([go(), go(), go(), go(), go(), go()], [f, f, { reply: "ok" }, f, f, f]);
  await t.start();
  await t.settle("failed");
  expect(t.sent.length).toBe(6);
});

test("한도·로그인 오류와 사용자 중단은 바로 멈춘다", async () => {
  for (const turn of [{ reply: "", error: "limit" }, { reply: "", error: "needs-login" }, { reply: "", interrupted: true }] as TurnResult[]) {
    const t = setup([go(), go()], [turn]);
    await t.start();
    await t.settle("paused");
    expect(t.sent.length).toBe(1);
  }
});

test("판단 중에 일시정지하면 늦게 온 지시는 버린다", async () => {
  let release!: (d: Decision) => void;
  const t = setup([new Promise<Decision>((r) => (release = r))]);
  const { id } = await t.start();
  await until(() => t.inputs.length === 1);
  await t.runner.pause(id, "일시정지");
  release(go());
  await Bun.sleep(5);
  expect([t.sent.length, (await t.get()).status]).toEqual([0, "paused"]);
});

test("같은 채팅에 두 번 시작할 수 없고, 빈 목표도 안 된다", async () => {
  const t = setup([new Promise<Decision>(() => {})]);
  await expect(t.start({ text: "  " })).rejects.toThrow();
  await t.start();
  await expect(t.start()).rejects.toThrow();
});

test("사용자가 끼어들면 멈추고, 재개하면 그 글을 비서가 본다", async () => {
  const t = setup([new Promise<Decision>(() => {}), done]);
  const { id } = await t.start();
  await until(() => t.inputs.length === 1);
  await t.runner.intervene("/w", "main", "이건 빼줘");
  expect((await t.get()).pauseReason).toBe("사용자 개입");
  await t.runner.resume(id);
  await t.settle("done");
  expect(t.inputs[1]!.userNotes).toEqual(["이건 빼줘"]);
});

test("권한: 질문은 비서가 답하고, B의 도구 권한은 사람에게, A는 비서가 정한다", async () => {
  const ask = { tool: "AskUserQuestion", input: {} };
  const bash = { tool: "Bash", input: {} };
  for (const autonomy of ["ask-user", "auto"] as const) {
    let finish!: (r: TurnResult) => void;
    const decisions: Decision[] = [go(), { action: "answer", answers: { q: "a" }, note }, { action: "permit", allow: false, note }];
    const host: GoalHost = { instruct: () => new Promise((r) => (finish = r)), diffStat: async () => "", changed: () => {} };
    const runner = new GoalRunner(new GoalStore(), async () => ({ decision: decisions.shift(), costUsd: 0 }), host);
    expect(await runner.permission("/w", "main", bash)).toBeNull();
    await runner.start({ text: "t", autonomy, workspaceId: "/w", chatId: "main", cwd: "/w" });
    await until(() => !!finish);
    expect(await runner.permission("/w", "main", ask)).toEqual({ allow: true, answers: { q: "a" } });
    const r = await runner.permission("/w", "main", bash);
    const status = (await runner.list("/w"))[0]!.status;
    if (autonomy === "auto") expect(r).toEqual({ allow: false });
    else {
      expect([r, status]).toEqual([null, "waiting-user"]);
      await runner.answered("/w", "main");
      expect((await runner.list("/w"))[0]!.status).toBe("running");
    }
    await runner.chatClosed("/w", "main");
    expect((await runner.list("/w"))[0]!.status).toBe("stopped");
  }
});

test("결정이 없거나 비서가 터지면 paused, 연결이 끊기면 연결 끊김", async () => {
  const a = setup([undefined]);
  await a.start();
  await a.settle("paused");
  expect((await a.get()).pauseReason).toBe("비서가 결정을 내지 못함");
  const b = setup([Promise.reject(new Error("터짐"))]);
  await b.start();
  await b.settle("paused");
  expect((await b.get()).pauseReason).toBe("터짐");
  const c = setup([new Promise<Decision>(() => {})]);
  await c.start();
  await c.runner.closeAll("연결 끊김");
  expect((await c.get()).pauseReason).toBe("연결 끊김");
});

test("지시를 보내기 직전(저장 중)에 중단하면 지시가 나가지 않는다", async () => {
  const sent: string[] = [];
  let release!: () => void;
  const saving = new Promise<void>((r) => (release = r));
  let held = false;
  class SlowStore extends GoalStore {
    override async put(goal: Goal): Promise<void> {
      await super.put(goal);
      if (goal.status === "running" && !held) {
        held = true;
        await saving;
      }
    }
  }
  const runner = new GoalRunner(new SlowStore(), async () => ({ decision: go(), costUsd: 0 }), {
    instruct: async (_g, text) => (sent.push(text), { reply: "ok" }),
    diffStat: async () => "",
    changed: () => {},
  });
  const { id } = await runner.start({ text: "목표", workspaceId: "/w", chatId: "main", cwd: "/w" });
  await until(() => held);
  await runner.stop(id);
  release();
  await Bun.sleep(10);
  expect(sent).toEqual([]);
});

test("A라도 비서가 다 못 보는 긴 입력은 사람에게 묻는다", async () => {
  let release = () => {};
  const t = setup([go(), { action: "permit", allow: true, note }]);
  const turn = new Promise<TurnResult>((r) => (release = () => r({ reply: "ok" })));
  t.host.instruct = async () => turn;
  await t.start({ autonomy: "auto" });
  await t.settle("running");
  const answer = await t.runner.permission("/w", "main", { tool: "Bash", input: { command: "x".repeat(5000) } });
  expect([answer, (await t.get()).status, t.inputs.length]).toEqual([null, "waiting-user", 1]);
  await t.runner.stop((await t.get()).id);
  release();
});
