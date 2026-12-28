import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, Goal, ServerMsg, Squad } from "../../shared/protocol";
import { Connection, type ConnectionDeps } from "../connection";
import type { Clock } from "./limitResume";
import { GoalStore, SquadStore } from "./store";

let tmp: string;
let repo: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "limitc-")));
  repo = path.join(tmp, "repo");
  Bun.spawnSync(["mkdir", "-p", repo]);
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: repo });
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

/** 첫 작업 턴만 한도에 걸린다. 시계는 reset()을 부를 때까지 멈춰 있다. */
function setup(harness = "claude") {
  const sent: ServerMsg[] = [];
  let now = 1_000_000_000;
  let timers: { at: number; fn: () => void }[] = [];
  const clock: Clock = {
    now: () => now,
    after: (ms, fn) => {
      const t = { at: now + ms, fn };
      timers.push(t);
      return () => void (timers = timers.filter((x) => x !== t));
    },
  };
  const reset = now + 3600_000;
  let turns = 0;
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [{ id: harness, label: harness, installed: true, loginCommand: "", installHint: "" }],
      open: () => ({
        async *send(): AsyncGenerator<ChatEvent> {
          if (turns++ === 0) yield { type: "error", kind: "limit", message: "한도" };
          else yield { type: "done", costUsd: 0.1 };
        },
        interrupt: async () => {},
        close: async () => {},
      }),
    },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    goals: new GoalStore(),
    squads: new SquadStore(),
    judge: async (i) => ({ decision: i.goal.step === 0 ? { action: "instruct", text: "해", note: "n" } : { action: "done", evidence: "e", note: "n" }, costUsd: 0 }),
    planner: async () => ({ tasks: [{ name: "one", text: "첫째" }], costUsd: 0 }),
    synth: async () => ({ verdict: { achieved: true, summary: "됨" }, costUsd: 0 }),
    usage: async () => ({ fiveHour: 100, resets: { fiveHour: reset } }),
    clock,
    chatDir: path.join(tmp, "chats"),
    worktreeRoot: path.join(tmp, "wt"),
  };
  const c = new Connection((m) => sent.push(m), deps);
  const goal = (): Goal | undefined => sent.flatMap((m) => (m.type === "goal.update" ? [m.goal] : [])).at(-1);
  const squad = (): Squad | undefined => sent.flatMap((m) => (m.type === "squad.update" ? [m.squad] : [])).at(-1);
  /** 리셋 뒤로 시계를 옮긴다. */
  const passReset = () => {
    now = reset + 120_000;
    for (const t of timers.splice(0)) t.fn();
  };
  const start = async () => {
    await c.handle({ type: "workspace.open", dir: repo });
    await c.handle({ type: "chat.open", workspaceId: repo, chatId: "main", harness });
    await c.handle({ type: "goal.start", workspaceId: repo, chatId: "main", text: "목표" });
  };
  /** 채팅이 다른 응답을 하는 중인 것처럼 만든다. 사용자가 보내면 예약이 취소되므로 상태를 직접 바꾼다. */
  const busy = () => {
    (c as unknown as { workspaces: Map<string, { chats: Map<string, { busy: boolean }> }> }).workspaces.get(repo)!.chats.get("main")!.busy = true;
  };
  return { c, sent, goal, squad, passReset, start, busy, timers: () => timers.length };
}

test("Claude 채팅의 목표는 리셋 뒤에 재개해 끝난다", async () => {
  const t = setup();
  await t.start();
  await until(() => t.goal()?.resumeAt !== undefined);
  t.passReset();
  await until(() => t.goal()?.status === "done");
  await t.c.close();
});

test("Claude가 아닌 에이전트의 작업 턴 한도는 예약하지 않는다", async () => {
  const t = setup("codex");
  await t.start();
  await until(() => t.goal()?.status === "paused");
  await Bun.sleep(20);
  expect([t.goal()?.resumeAt, t.timers()]).toEqual([undefined, 0]);
  await t.c.close();
});

test("리셋 때 채팅이 응답 중이면 재개하지 않고 이유를 남긴다", async () => {
  const t = setup();
  await t.start();
  await until(() => t.goal()?.resumeAt !== undefined);
  t.busy();
  t.passReset();
  await until(() => !!t.goal()?.pauseReason?.startsWith("자동 재개하지 못했습니다"));
  expect(t.goal()).toMatchObject({ status: "paused", pauseReason: "자동 재개하지 못했습니다: 응답이 끝난 뒤에 재개해 주세요" });
  expect(t.goal()?.resumeAt).toBeUndefined();
  await t.c.close();
});

test("연결이 끊기면 예약을 지운다", async () => {
  const t = setup();
  await t.start();
  await until(() => t.goal()?.resumeAt !== undefined);
  await t.c.close();
  expect([t.goal()?.status, t.goal()?.resumeAt, t.timers()]).toEqual(["paused", undefined, 0]);
});

test("분업 하위 작업은 채팅을 확인하는 분업 재개의 길로 이어 간다", async () => {
  const t = setup();
  await t.c.handle({ type: "workspace.open", dir: repo });
  await t.c.handle({ type: "squad.plan", workspaceId: repo, text: "일" });
  await until(() => t.squad()?.status === "awaiting-approval");
  await t.c.handle({ type: "squad.approve", squadId: t.squad()!.id, tasks: [{ name: "one", text: "첫째" }] });
  await until(() => t.goal()?.resumeAt !== undefined);
  t.passReset();
  await until(() => t.squad()?.status === "done");
  await t.c.close();
});
