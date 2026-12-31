// board.read: 저장소의 목표를 카드로 보낸다. 폰에서는 쓸 수 없고, 폰 연결로 흘리지도 않는다. 임시 폴더만 쓴다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Goal, ServerMsg } from "../shared/protocol";
import { ProjectStore } from "./chief/projects";
import { Connection } from "./connection";
import { GoalStore, SquadStore } from "./goal/store";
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
