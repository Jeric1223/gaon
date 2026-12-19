import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Goal } from "../../shared/protocol";
import { GoalStore } from "./store";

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
