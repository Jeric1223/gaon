import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, Goal, ServerMsg } from "../../shared/protocol";
import { Connection, type ConnectionDeps } from "../connection";
import type { OpenSessionOptions } from "../harness/manager";
import type { Decision, JudgeInput } from "./judge";
import { Hub } from "../phone/hub";
import { GoalStore, TodoStore } from "./store";

let tmp: string;
beforeEach(async () => void (tmp = await mkdtemp(path.join(tmpdir(), "goalc-"))));
afterEach(() => rm(tmp, { recursive: true, force: true }));

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 300 && !cond(); i++) await Bun.sleep(1);
  expect(cond()).toBe(true);
};

/** hold가 참이면 턴이 interrupt나 release까지 끝나지 않는다. */
function setup(decisions: Decision[], hold = false, more: Partial<ConnectionDeps> = {}) {
  const sent: ServerMsg[] = [];
  const opened: OpenSessionOptions[] = [];
  const texts: string[] = [];
  let release = () => {};
  let interrupted = 0;
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: (o) => {
        opened.push(o);
        return {
          async *send(text: string): AsyncGenerator<ChatEvent> {
            texts.push(text);
            if (hold) await new Promise<void>((r) => (release = r));
            yield { type: "text", text: "했습니다" };
            yield { type: "done", costUsd: 0.5 };
          },
          interrupt: async () => void (interrupted++, release()),
          close: async () => release(),
        };
      },
    },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    goals: new GoalStore(),
    judge: async () => {
      const decision = decisions.shift();
      if (!decision) await new Promise(() => {});
      return { decision, costUsd: 0.1 };
    },
    chatDir: path.join(tmp, "chats"),
    ...more,
  };
  const c = new Connection((m) => sent.push(m), deps);
  const goal = (): Goal | undefined => sent.flatMap((m) => (m.type === "goal.update" ? [m.goal] : [])).at(-1);
  const open = async () => {
    await c.handle({ type: "workspace.open", dir: tmp });
    await c.handle({ type: "chat.open", harness: "claude", workspaceId: tmp });
  };
  const start = () => c.handle({ type: "goal.start", workspaceId: tmp, chatId: "main", text: "목표" });
  return { c, sent, opened, texts, goal, open, start, release: () => release(), interrupted: () => interrupted };
}
const go: Decision = { action: "instruct", text: "README 써", note: "n" };
const done: Decision = { action: "done", evidence: "e", note: "n" };

test("goal.start는 지시를 작업 채팅에 보내고 화면에도 알린다", async () => {
  const t = setup([go, done]);
  await t.open();
  await t.start();
  await until(() => t.goal()?.status === "done");
  expect(t.texts[0]).toContain("README 써");
  expect(t.sent).toContainEqual({ type: "chat.user", workspaceId: tmp, chatId: "main", text: "README 써" });
  expect(t.goal()!.costUsd).toBeCloseTo(0.7);
  await t.c.handle({ type: "goal.list", workspaceId: tmp });
  expect(t.sent.at(-1)).toMatchObject({ type: "goal.list", workspaceId: tmp, goals: [{ status: "done" }] });
});

test("사용자가 채팅에 글을 보내면 글은 가고 목표는 멈춘다", async () => {
  const t = setup([]);
  await t.open();
  await t.start();
  await t.c.handle({ type: "chat.send", workspaceId: tmp, chatId: "main", text: "잠깐" });
  expect(t.texts.at(-1)).toContain("잠깐");
  expect(t.goal()).toMatchObject({ status: "paused", pauseReason: "사용자 개입" });
});

test("chat.interrupt는 일시정지, chat.close는 중단, close는 연결 끊김", async () => {
  for (const [how, status] of [["chat.interrupt", "paused"], ["chat.close", "stopped"], ["close", "paused"]] as const) {
    const t = setup([go], true);
    await t.open();
    await t.start();
    await until(() => t.texts.length === 1);
    if (how === "close") await t.c.close();
    else await t.c.handle({ type: how, workspaceId: tmp, chatId: "main" });
    await until(() => t.goal()?.status === status);
    t.release();
  }
});

test("goal.stop은 도는 턴도 끊는다", async () => {
  const t = setup([go], true);
  await t.open();
  await t.start();
  await until(() => t.texts.length === 1);
  await t.c.handle({ type: "goal.stop", goalId: t.goal()!.id });
  expect(t.interrupted()).toBe(1);
  expect(t.goal()!.status).toBe("stopped");
});

test("응답 중이거나 일반 채팅이면 시작할 수 없다", async () => {
  const t = setup([], true);
  await t.open();
  void t.c.handle({ type: "chat.send", workspaceId: tmp, chatId: "main", text: "a" });
  await until(() => t.texts.length === 1);
  await t.start();
  expect(t.sent.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("응답이 끝난 뒤") });
  expect(t.goal()).toBeUndefined();
  t.release();

  const chatDir = path.join(tmp, "chats");
  await t.c.handle({ type: "workspace.open", dir: chatDir, chat: true });
  await t.c.handle({ type: "chat.open", harness: "claude", workspaceId: chatDir });
  await t.c.handle({ type: "goal.start", workspaceId: chatDir, chatId: "main", text: "x" });
  expect(t.sent.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("일반 채팅") });
});

test("B: 도구 권한은 사람에게 묻고, 질문은 비서가 답한다", async () => {
  const t = setup([go, { action: "answer", answers: { q: "a" }, note: "n" }], true);
  await t.open();
  await t.start();
  await until(() => t.texts.length === 1);
  const ask = t.opened[0]!.askPermission;
  expect(await ask({ tool: "AskUserQuestion", input: {} })).toEqual({ allow: true, answers: { q: "a" } });
  expect(t.sent.some((m) => m.type === "permission.request")).toBe(false);
  const bash = ask({ tool: "Bash", input: {} });
  await until(() => t.sent.some((m) => m.type === "permission.request"));
  expect(t.goal()!.status).toBe("waiting-user");
  const req = t.sent.find((m) => m.type === "permission.request") as Extract<ServerMsg, { type: "permission.request" }>;
  await t.c.handle({ type: "permission.answer", id: req.id, allow: true });
  expect(await bash).toEqual({ allow: true });
  await until(() => t.goal()?.status === "running");
  t.release();
});

test("A: 카드에 나에게 온 이유가 실리고, 카드가 떠 있어도 다른 요청은 비서가 답하며, 카드에 모두 답해야 이어진다", async () => {
  const t = setup([go, { action: "permit", allow: true, note: "n" }], true);
  await t.open();
  await t.c.handle({ type: "goal.start", workspaceId: tmp, chatId: "main", text: "목표", autonomy: "auto" });
  await until(() => t.texts.length === 1);
  const ask = t.opened[0]!.askPermission;
  const cards = () => t.sent.filter((m): m is Extract<ServerMsg, { type: "permission.request" }> => m.type === "permission.request");
  const push = ask({ tool: "Bash", input: { command: "git push" } });
  const outside = ask({ tool: "Bash", input: { command: "rm -rf /etc/x" } });
  await until(() => cards().length === 2);
  expect(cards().map((m) => m.why)).toEqual(["원격 저장소나 git 기록을 바꾸는 명령", "작업 폴더 밖이거나 어디를 지우는지 확인할 수 없는 삭제"]);
  expect(await ask({ tool: "Bash", input: { command: "rm -rf dist" } })).toEqual({ allow: true });
  await t.c.handle({ type: "permission.answer", id: cards()[0]!.id, allow: false });
  expect(await push).toEqual({ allow: false });
  expect(t.goal()!.status).toBe("waiting-user");
  await t.c.handle({ type: "permission.answer", id: cards()[1]!.id, allow: false });
  expect(await outside).toEqual({ allow: false });
  expect(t.goal()!.status).toBe("running");
  t.release();
});

test("나갔다 와서 같은 채팅을 이어 열면 목표가 그 채팅에 다시 붙고, 비서가 마지막 답을 본다", async () => {
  const store = new GoalStore();
  const inputs: JudgeInput[] = [];
  // 첫 판단만 지시하고, 두 번째 판단은 끝나지 않는 사이에 연결이 끊긴다.
  const decisions: Decision[] = [go];
  const sent2: ServerMsg[] = [];
  const texts: string[] = [];
  const base = (): ConnectionDeps => ({
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: () => ({
        async *send(text: string): AsyncGenerator<ChatEvent> {
          texts.push(text);
          yield { type: "text", text: `답${texts.length}` };
          yield { type: "done", costUsd: 0 };
        },
        interrupt: async () => {},
        close: async () => {},
      }),
    },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    goals: store,
    history: { list: async () => [], read: async () => ({ items: [{ type: "user", text: "README 써" }, { type: "text", text: "답1" }] }), search: async () => [] } as unknown as ConnectionDeps["history"],
    judge: async (i) => {
      inputs.push(structuredClone(i));
      const decision = decisions.shift();
      if (!decision) await new Promise(() => {});
      return { decision, costUsd: 0 };
    },
    chatDir: path.join(tmp, "chats"),
  });
  const c1 = new Connection(() => {}, base());
  await c1.handle({ type: "workspace.open", dir: tmp });
  await c1.handle({ type: "chat.open", harness: "claude", workspaceId: tmp });
  await c1.handle({ type: "goal.start", workspaceId: tmp, chatId: "main", text: "목표" });
  await until(() => texts.length === 1 && inputs.length === 2);
  await c1.close();
  const goalId = (await store.all())[0]!.id;
  expect((await store.all())[0]).toMatchObject({ status: "paused", pauseReason: "연결 끊김" });

  // 두 번째 연결: 화면이 같은 채팅을 세션 이어 열기로 다시 연다.
  decisions.push(go);
  const c2 = new Connection((m) => sent2.push(m), base());
  await c2.handle({ type: "workspace.open", dir: tmp });
  await c2.handle({ type: "chat.open", harness: "claude", workspaceId: tmp, resume: "s1" });
  await c2.handle({ type: "goal.list", workspaceId: tmp });
  expect(sent2.find((m) => m.type === "goal.list")).toMatchObject({ goals: [{ id: goalId, chatId: "main", status: "paused" }] });
  await c2.handle({ type: "goal.resume", goalId });
  await until(() => inputs.length === 3);
  expect(inputs[2]!.lastReply).toBe("답1");
  await c2.close();
});

test("앱을 껐다 켜도 같은 채팅을 다시 열면 목표가 그 채팅에 붙고, 재개하면 비서가 이어서 지시한다", async () => {
  const file = path.join(tmp, "goals.json");
  const inputs: JudgeInput[] = [];
  const decisions: Decision[] = [go];
  const texts: string[] = [];
  const sent2: ServerMsg[] = [];
  const base = (store: GoalStore): ConnectionDeps => ({
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: () => ({
        async *send(text: string): AsyncGenerator<ChatEvent> {
          texts.push(text);
          yield { type: "text", text: `답${texts.length}` };
          yield { type: "done", costUsd: 0 };
        },
        interrupt: async () => {},
        close: async () => {},
      }),
    },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    goals: store,
    history: { list: async () => [], read: async () => ({ items: [{ type: "user", text: "README 써" }, { type: "text", text: "답1" }] }), search: async () => [] } as unknown as ConnectionDeps["history"],
    judge: async (i) => {
      inputs.push(structuredClone(i));
      const decision = decisions.shift();
      if (!decision) await new Promise(() => {});
      return { decision, costUsd: 0 };
    },
    chatDir: path.join(tmp, "chats"),
  });
  // 첫 실행: 비서가 한 번 지시하고 다음 판단 중에 앱이 꺼진다(연결 정리 없이 프로세스가 끝남).
  const c1 = new Connection(() => {}, base(new GoalStore(file)));
  await c1.handle({ type: "workspace.open", dir: tmp });
  await c1.handle({ type: "chat.open", harness: "claude", workspaceId: tmp, chatId: "c1" });
  await c1.handle({ type: "goal.start", workspaceId: tmp, chatId: "c1", text: "목표" });
  await until(() => texts.length === 1 && inputs.length === 2);

  // 다시 켠 앱: 같은 파일을 새로 읽고, 화면이 저장해 둔 채팅(c1, 세션 s1)을 다시 연다.
  decisions.push(go);
  const store2 = new GoalStore(file);
  const c2 = new Connection((m) => sent2.push(m), base(store2));
  await c2.handle({ type: "workspace.open", dir: tmp });
  await c2.handle({ type: "chat.open", harness: "claude", workspaceId: tmp, chatId: "c1", resume: "s1" });
  await c2.handle({ type: "goal.list", workspaceId: tmp });
  const goal = (await store2.all())[0]!;
  expect(sent2.find((m) => m.type === "goal.list")).toMatchObject({ goals: [{ id: goal.id, chatId: "c1", status: "paused", pauseReason: "앱 재시작" }] });
  await c2.handle({ type: "goal.resume", goalId: goal.id });
  await until(() => inputs.length === 3);
  expect(inputs[2]!.lastReply).toBe("답1");
  await until(() => texts.length === 2);
  expect(sent2.some((m) => m.type === "chat.event" && m.chatId === "c1" && m.event.type === "text")).toBe(true);
  // c1은 꺼진 앱이라 닫지 않는다(닫으면 같은 파일에 두 연결이 동시에 써서 서로의 임시 파일을 덮는다).
  await c2.close();
});

test("goal.add는 도는 목표를 멈추지 않고 추가분을 화면에 알린다", async () => {
  const t = setup([]);
  await t.open();
  await t.start();
  await t.c.handle({ type: "goal.add", goalId: t.goal()!.id, text: "문서도" });
  expect(t.goal()).toMatchObject({ status: "deciding", added: ["문서도"] });
  await t.c.handle({ type: "goal.add", goalId: t.goal()!.id, text: " " });
  expect(t.sent.at(-1)).toMatchObject({ type: "error" });
});

test("다른 창이 돌리는 목표를 멈추면 그 창의 턴이 끊긴다", async () => {
  const hub = new Hub();
  const goals = new GoalStore();
  const a = setup([go], true, { hub, goals });
  const b = setup([], false, { hub, goals });
  await a.open();
  await a.start();
  await until(() => a.texts.length === 1);
  await b.c.handle({ type: "goal.stop", goalId: a.goal()!.id });
  expect([a.interrupted(), b.interrupted(), (await goals.all())[0]!.status]).toEqual([1, 0, "stopped"]);
  await a.c.close();
  await b.c.close();
});

test("할 일에서 시작하면 그 항목을 지우고, 시작하지 못하면 되돌린다", async () => {
  const todos = new TodoStore();
  await todos.put({ id: "t1", workspaceId: tmp, text: "목표", createdAt: 1 });
  const t = setup([go], true, { todos });
  await t.open();
  const start = (todoId: string, maxUsd?: number) => t.c.handle({ type: "goal.start", workspaceId: tmp, chatId: "main", text: "목표", todoId, ...(maxUsd ? { maxUsd } : {}) });

  await t.c.handle({ type: "goal.start", workspaceId: tmp, chatId: "main", text: "  ", todoId: "t1" });
  expect(t.sent.at(-1)).toMatchObject({ type: "error" });
  expect((await todos.all()).map((x) => x.id)).toEqual(["t1"]);

  await start("t1");
  expect(await todos.all()).toEqual([]);
  await start("t1");
  expect(t.sent.at(-1)).toMatchObject({ type: "error" });
  await t.c.close();
});
