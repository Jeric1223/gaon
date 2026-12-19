import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, Goal, ServerMsg } from "../../shared/protocol";
import { Connection, type ConnectionDeps } from "../connection";
import type { OpenSessionOptions } from "../harness/manager";
import type { Decision } from "./judge";
import { GoalStore } from "./store";

let tmp: string;
beforeEach(async () => void (tmp = await mkdtemp(path.join(tmpdir(), "goalc-"))));
afterEach(() => rm(tmp, { recursive: true, force: true }));

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 300 && !cond(); i++) await Bun.sleep(1);
  expect(cond()).toBe(true);
};

/** hold가 참이면 턴이 interrupt나 release까지 끝나지 않는다. */
function setup(decisions: Decision[], hold = false) {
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
