// 웹소켓으로 들어오는 상한·프로젝트 메시지와, 기존 목표 모드·분업이 상한에 막히는 모습.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, ClientMsg, ServerMsg } from "../../shared/protocol";
import { Connection, type ConnectionDeps } from "../connection";
import { GoalStore, SquadStore } from "../goal/store";
import { Hub } from "../phone/hub";
import { GoalLimits } from "./limits";
import { ProjectStore } from "./projects";
import { ChiefService } from "./service";

let tmp: string;
let repo: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "chiefc-")));
  repo = path.join(tmp, "repo");
  await mkdir(repo);
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: repo });
  git("init", "-q");
  await writeFile(path.join(repo, "README.md"), "# 가게 앱\n");
  git("add", ".");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 1000 && !cond(); i++) await Bun.sleep(2);
  expect(cond()).toBe(true);
};

function setup(over: Partial<ConnectionDeps> = {}) {
  const sent: ServerMsg[] = [];
  const limits = new GoalLimits();
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: () => ({
        // 끝나지 않는 턴.
        async *send(): AsyncGenerator<ChatEvent> {
          await new Promise(() => {});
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
    judge: async () => ({ decision: { action: "instruct", text: "해", note: "n" }, costUsd: 0 }),
    planner: async () => ({ tasks: [{ name: "one", text: "첫째" }, { name: "two", text: "둘째" }], costUsd: 0.2 }),
    synth: async () => ({ costUsd: 0 }),
    chatDir: path.join(tmp, "chats"),
    worktreeRoot: path.join(tmp, "wt"),
    limits,
    projects: new ProjectStore(),
    ...over,
  };
  const c = new Connection((m) => sent.push(m), deps);
  const last = <T extends ServerMsg["type"]>(type: T) => sent.filter((m): m is Extract<ServerMsg, { type: T }> => m.type === type).at(-1);
  return { c, sent, last, limits };
}

test("상한을 읽고 바꾼다. 잘못된 값은 거부하고 그대로 둔다", async () => {
  const t = setup();
  await t.c.handle({ type: "limits.get" });
  expect(t.last("limits")).toEqual({ type: "limits", maxConcurrent: 3, dailyUsd: 20, spentUsd: 0, leftUsd: 20 });
  await t.c.handle({ type: "limits.set", maxConcurrent: 1, dailyUsd: 5 });
  expect(t.last("limits")).toMatchObject({ maxConcurrent: 1, dailyUsd: 5 });
  await t.c.handle({ type: "limits.set", maxConcurrent: -1, dailyUsd: "많이" } as unknown as ClientMsg);
  expect(t.last("error")!.message).toContain("1~20");
  expect(await t.limits.settings()).toEqual({ maxConcurrent: 1, dailyUsd: 5 });
});

test("연 폴더만 프로젝트로 기억하고(일반 채팅 폴더 제외), 설명을 고치고 뺀다", async () => {
  const t = setup();
  await t.c.handle({ type: "workspace.open", chat: true });
  await t.c.handle({ type: "workspace.open", dir: repo });
  await t.c.handle({ type: "project.list" });
  expect(t.last("projects")!.list.map((p) => [p.path, p.description])).toEqual([[repo, "가게 앱"]]);
  const { id } = t.last("projects")!.list[0]!;
  await t.c.handle({ type: "project.describe", id, description: "새 설명" });
  expect(t.last("projects")!.list[0]!.description).toBe("새 설명");
  await t.c.handle({ type: "project.remove", id: repo });
  expect(t.last("error")!.message).toContain("목록에 없는");
  await t.c.handle({ type: "project.remove", id });
  expect(t.last("projects")!.list).toEqual([]);
});

test("폰은 상한과 프로젝트 목록을 읽거나 바꾸지 못한다", async () => {
  const hub = new Hub();
  for (const type of ["limits.get", "limits.set", "project.list", "project.describe", "project.remove"]) {
    await expect(hub.route("x", { type } as ClientMsg)).rejects.toThrow("폰에서 쓸 수 없는 명령");
  }
});

test("목표 모드의 시작이 상한에 막히면 이유와 바꾸는 곳을 화면에 보낸다", async () => {
  const t = setup();
  await t.c.handle({ type: "workspace.open", dir: repo });
  for (const chatId of ["main", "b"]) await t.c.handle({ type: "chat.open", harness: "claude", workspaceId: repo, chatId });
  await t.c.handle({ type: "limits.set", maxConcurrent: 1, dailyUsd: 20 });
  await t.c.handle({ type: "goal.start", workspaceId: repo, chatId: "main", text: "하나" });
  await t.c.handle({ type: "goal.start", workspaceId: repo, chatId: "b", text: "둘" });
  expect(t.last("error")!.message).toBe("동시에 도는 목표가 상한(1개)에 닿았습니다. 설정 → 비서에서 바꿀 수 있습니다");
  await t.c.handle({ type: "goal.list", workspaceId: repo });
  expect(t.last("goal.list")!.goals.map((g) => g.text)).toEqual(["하나"]);
  await t.c.close();
});

test("분업의 하위 작업이 상한에 막히면 실패가 아니라 이유가 있는 일시정지다. 플래너 비용도 센다", async () => {
  const t = setup();
  await t.c.handle({ type: "workspace.open", dir: repo });
  await t.c.handle({ type: "limits.set", maxConcurrent: 1, dailyUsd: 20 });
  await t.c.handle({ type: "squad.plan", workspaceId: repo, text: "두 가지" });
  await until(() => t.last("squad.update")?.squad.status === "awaiting-approval");
  expect(await t.limits.spentToday()).toBeCloseTo(0.2);
  const { id, tasks } = t.last("squad.update")!.squad;
  await t.c.handle({ type: "squad.approve", squadId: id, tasks: tasks.map(({ name, text }) => ({ name, text })) });
  await until(() => !!t.last("squad.update")?.squad.tasks.some((x) => x.status === "paused"));
  const squad = t.last("squad.update")!.squad;
  expect(squad.tasks.map((x) => x.status).sort()).toEqual(["paused", "running"]);
  expect(squad.tasks.find((x) => x.status === "paused")!.error).toContain("동시에 도는 목표가 상한(1개)");
  await t.c.close();
});

test("플래너가 실패해도 이미 쓴 비용은 하루 장부에 더한다", async () => {
  const t = setup({ planner: async () => Promise.reject(Object.assign(new Error("플래너 실패"), { costUsd: 0.6 })) });
  await t.c.handle({ type: "workspace.open", dir: repo });
  await t.c.handle({ type: "squad.plan", workspaceId: repo, text: "두 가지" });
  await until(() => t.last("squad.update")?.squad.status === "failed");
  expect(t.last("squad.update")!.squad.costUsd).toBeCloseTo(0.6);
  expect(await t.limits.spentToday()).toBeCloseTo(0.6);
});

test("금액 없이 끝난 작업 턴은 0이 아니라 모르는 비용으로 장부에 들어간다", async () => {
  const t = setup({
    harness: {
      list: () => [{ id: "codex", label: "Codex CLI", installed: true, loginCommand: "", installHint: "" }],
      open: () => ({
        async *send(): AsyncGenerator<ChatEvent> {
          yield { type: "done" };
        },
        interrupt: async () => {},
        close: async () => {},
      }),
    },
    judge: (() => {
      let n = 0;
      return async () => ({ decision: n++ ? { action: "done" as const, evidence: "e", note: "n" } : { action: "instruct" as const, text: "해", note: "n" }, costUsd: 0 });
    })(),
    goals: new GoalStore(),
  });
  await t.c.handle({ type: "workspace.open", dir: repo });
  await t.c.handle({ type: "chat.open", harness: "codex", workspaceId: repo, chatId: "a" });
  await t.c.handle({ type: "goal.start", workspaceId: repo, chatId: "a", text: "목표", maxUsd: 4 });
  await until(() => t.last("goal.update")?.goal.status === "done");
  expect(t.last("goal.update")!.goal).toMatchObject({ costUnknown: true, costUsd: 0 });
  expect(await t.limits.spentToday()).toBe(4);
});

test("창마다 연결이 달라도 비서 대화는 하나이고, 폰은 쓰지 못한다", async () => {
  const opened: unknown[] = [];
  const chief = new ChiefService({
    dir: path.join(tmp, "chief"),
    projects: new ProjectStore(),
    goals: new GoalStore(),
    limits: new GoalLimits(),
    open: (o) => (
      opened.push(o),
      {
        async *send() {
          yield { type: "text" as const, text: "답" };
          yield { type: "done" as const, sessionId: "s", costUsd: 0 };
        },
        interrupt: async () => {},
        close: async () => {},
      }
    ),
  });
  const hub = new Hub();
  const phone: ServerMsg[] = [];
  hub.subscribe((e) => phone.push(e.msg));
  const a = setup({ chief, hub });
  const b = setup({ chief, hub });
  await a.c.handle({ type: "chief.open" });
  await b.c.handle({ type: "chief.open" });
  await a.c.handle({ type: "chief.send", text: "안녕" });
  await until(() => b.last("chief.state")?.items.length === 2 && !b.last("chief.state")!.busy);
  expect(a.last("chief.state")).toEqual(b.last("chief.state")!);
  expect(opened).toHaveLength(1);
  expect(phone.filter((m) => m.type === "chief.state")).toEqual([]);
  for (const type of ["chief.open", "chief.send", "chief.stop", "chief.model"]) {
    await expect(hub.route("x", { type } as ClientMsg)).rejects.toThrow("폰에서 쓸 수 없는 명령");
    await a.c.handle({ type, text: "폰에서" } as unknown as ClientMsg, "phone");
    expect(a.last("error")!.message).toContain("폰에서 쓸 수 없는");
  }
  // 닫은 창에는 더 보내지 않는다.
  const count = a.sent.length;
  await a.c.close();
  await b.c.handle({ type: "chief.send", text: "또" });
  await until(() => b.last("chief.state")?.items.length === 4 && !b.last("chief.state")!.busy);
  expect(a.sent.length).toBe(count);
});
