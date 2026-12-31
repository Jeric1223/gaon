// board.read: 저장소의 목표를 카드로 보낸다. 폰에서는 쓸 수 없고, 폰 연결로 흘리지도 않는다. 임시 폴더만 쓴다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, Goal, ServerMsg } from "../shared/protocol";
import { ProjectStore } from "./chief/projects";
import { Connection } from "./connection";
import { GoalStore, SquadStore, TodoStore } from "./goal/store";
import { Hub, type HubEvent } from "./phone/hub";

let tmp: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "conn-board-")));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

test("모든 프로젝트의 목표를 카드로 보내고, 폰에는 보내지 않는다", async () => {
  const goals = new GoalStore();
  const projects = new ProjectStore();
  await projects.touch(tmp);
  const goal = (id: string, status: Goal["status"]): Goal => ({ id, workspaceId: tmp, chatId: "c", cwd: tmp, text: id, autonomy: "auto", model: "m", step: 0, maxSteps: 3, costUsd: 0, status, log: [], createdAt: 1, updatedAt: 2 });
  await goals.put(goal("a", "waiting-user"));
  await goals.put(goal("b", "done"));
  const sent: ServerMsg[] = [];
  const hub = new Hub();
  const events: HubEvent[] = [];
  hub.subscribe((e) => events.push(e));
  const c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => { throw new Error("안 씀"); } },
    startGateway: async () => { throw new Error("안 씀"); },
    goals,
    squads: new SquadStore(),
    projects,
    hub,
    // 실제 gh를 부르지 않는다.
    gh: async () => {
      throw new Error("점검에서는 gh를 쓰지 않습니다");
    },
  });
  const before = events.length;

  await c.handle({ type: "board.read" });
  const board = sent.flatMap((m) => (m.type === "board" ? [m.cards] : [])).at(-1)!;
  expect(board.map((x) => [x.id, x.column, x.project])).toEqual([["a", "waiting", path.basename(tmp)], ["b", "done", path.basename(tmp)]]);
  expect(events.length).toBe(before);

  await c.handle({ type: "board.read" }, "phone");
  expect(sent.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("폰에서 쓸 수 없는") });
  expect(sent.filter((m) => m.type === "board")).toHaveLength(1);
  await c.close();
});

test("다른 창에서 응답 중인 채팅도 진행 중에 보인다", async () => {
  const hub = new Hub();
  let finish = () => {};
  const make = (sent: ServerMsg[]) =>
    new Connection((m) => sent.push(m), {
      packs: [],
      secrets: { get: async () => undefined, set: async () => {} },
      harness: {
        list: () => [],
        open: () => ({
          async *send(): AsyncGenerator<ChatEvent> {
            await new Promise<void>((r) => (finish = r));
            yield { type: "done", costUsd: 0.25 };
          },
          interrupt: async () => {},
          close: async () => {},
        }),
      },
      startGateway: async () => {
        throw new Error("안 씀");
      },
      hub,
    });
  const mine: ServerMsg[] = [];
  const a = make([]);
  const b = make(mine);
  await a.handle({ type: "workspace.open", dir: tmp });
  await a.handle({ type: "chat.open", harness: "claude" });
  const read = async () => {
    await b.handle({ type: "board.read" });
    return mine.flatMap((m) => (m.type === "board" ? [m.cards] : [])).at(-1)!;
  };
  const sending = a.handle({ type: "chat.send", text: "긴 일" });
  await Bun.sleep(10);
  expect(await read()).toMatchObject([{ column: "running", title: "긴 일", doing: "응답 중", workspaceId: tmp, chatId: "main" }]);
  finish();
  await sending;
  expect(await read()).toEqual([]);
  await a.close();
  await b.close();
});

test("할 일은 적은 순서로 보이고 옮기고 지운다. 모르는 폴더와 폰은 거부한다", async () => {
  const sent: ServerMsg[] = [];
  const projects = new ProjectStore();
  await projects.touch(tmp);
  const c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => { throw new Error("안 씀"); } },
    startGateway: async () => { throw new Error("안 씀"); },
    projects,
    todos: new TodoStore(),
  });
  const board = async () => {
    await c.handle({ type: "board.read" });
    return sent.flatMap((m) => (m.type === "board" ? [m.cards] : [])).at(-1)!;
  };
  await c.handle({ type: "todo.add", workspaceId: tmp, text: "하나" });
  await c.handle({ type: "todo.add", workspaceId: tmp, text: "둘" });
  const [one, two] = await board();
  expect([one, two].map((x) => [x!.column, x!.todo, x!.text])).toEqual([["todo", true, "하나"], ["todo", true, "둘"]]);

  await c.handle({ type: "todo.move", id: two!.id, before: one!.id });
  expect((await board()).map((x) => x.text)).toEqual(["둘", "하나"]);
  await c.handle({ type: "todo.remove", id: two!.id });
  expect((await board()).map((x) => x.text)).toEqual(["하나"]);

  await c.handle({ type: "todo.add", workspaceId: path.join(tmp, "nowhere"), text: "x" });
  expect(sent.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("프로젝트가 올바르지") });
  await c.handle({ type: "todo.add", workspaceId: tmp, text: "  " });
  expect(sent.at(-1)).toMatchObject({ type: "error" });
  await c.handle({ type: "todo.remove", id: one!.id }, "phone");
  expect(sent.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("폰에서 쓸 수 없는") });
  expect(await board()).toHaveLength(1);
  await c.close();
});
