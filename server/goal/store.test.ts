import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Goal, Squad } from "../../shared/protocol";
import { GoalStore, SquadStore } from "./store";

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(path.join(tmpdir(), "goal-"))));
afterEach(() => rm(dir, { recursive: true, force: true }));

const goal = (over: Partial<Goal> = {}): Goal => ({ id: "g1", workspaceId: "/w", chatId: "main", cwd: "/w", text: "t", autonomy: "ask-user", model: "sonnet", step: 0, maxSteps: 30, costUsd: 0, status: "done", log: [], createdAt: 1, updatedAt: 1, ...over });

test("put한 목표가 새 인스턴스에서 읽힌다", async () => {
  const file = path.join(dir, "goals.json");
  const s = new GoalStore(file);
  await Promise.all([s.put(goal()), s.put(goal({ id: "g2" }))]);
  expect((await new GoalStore(file).all()).map((g) => g.id)).toEqual(["g1", "g2"]);
});

test("돌던 목표는 paused(앱 재시작)로 읽히고 done은 그대로", async () => {
  const file = path.join(dir, "goals.json");
  const s = new GoalStore(file);
  await s.put(goal({ id: "a", status: "running" }));
  await s.put(goal({ id: "b", status: "deciding" }));
  await s.put(goal({ id: "c", status: "waiting-user" }));
  await s.put(goal({ id: "d" }));
  const all = await new GoalStore(file).all();
  expect(all.map((g) => g.status)).toEqual(["paused", "paused", "paused", "done"]);
  expect(all[0]!.pauseReason).toBe("앱 재시작");
});

test("깨진 파일이면 비어 있고 원본은 .bad로 남는다", async () => {
  const file = path.join(dir, "goals.json");
  await writeFile(file, "{깨짐");
  expect(await new GoalStore(file).all()).toEqual([]);
  expect(await readFile(`${file}.bad`, "utf8")).toBe("{깨짐");
});

const squad = (over: Partial<Squad> = {}): Squad => ({ id: "s1", workspaceId: "/w", text: "t", tasks: [], maxParallel: 3, costUsd: 0, status: "done", createdAt: 1, updatedAt: 1, ...over });

test("돌던 분업은 paused(앱 재시작)로, 나누던 분업은 failed로 읽힌다", async () => {
  const file = path.join(dir, "squads.json");
  const s = new SquadStore(file);
  await s.put(squad({ id: "a", status: "running", tasks: [{ id: "t1", name: "a", text: "x", status: "running" }, { id: "t2", name: "b", text: "y", status: "done" }] }));
  await s.put(squad({ id: "b", status: "judging" }));
  await s.put(squad({ id: "c", status: "planning" }));
  await s.put(squad({ id: "d", status: "awaiting-approval" }));
  const all = await new SquadStore(file).all();
  expect(all.map((x) => x.status)).toEqual(["paused", "paused", "failed", "awaiting-approval"]);
  expect(all[0]!.pauseReason).toBe("앱 재시작");
  expect(all[0]!.tasks.map((t) => t.status)).toEqual(["paused", "done"]);
});
