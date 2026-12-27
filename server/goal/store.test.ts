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

test("도는 목표 수를 바뀔 때만 알리고, 다시 켜서 멈춘 목표는 세지 않는다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "goal-moving-"));
  try {
    const file = path.join(dir, "goals.json");
    const g = (id: string, status: string) => ({ id, status }) as Goal;
    const seen: number[] = [];
    const store = new GoalStore(file);
    store.watchMoving((n) => seen.push(n));
    for (const [id, status] of [["a", "scheduled"], ["b", "running"], ["b", "deciding"], ["c", "waiting-user"], ["d", "paused"], ["a", "stopped"], ["b", "failed"]] as const) await store.put(g(id, status));
    expect(seen).toEqual([0, 1, 2, 3, 2, 1]);

    const again: number[] = [];
    const next = new GoalStore(file);
    next.watchMoving((n) => again.push(n));
    await next.put(g("e", "running"));
    expect(again).toEqual([0, 1]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
