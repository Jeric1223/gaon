import { expect, test } from "bun:test";
import type { Goal, Squad } from "../../shared/protocol";
import { latestSquad, squadCosts, squadOfGoal } from "./squad";

const goal = (id: string, costUsd: number): Goal => ({ id, workspaceId: "/w", chatId: id, cwd: "/w", text: "t", autonomy: "ask-user", model: "sonnet", step: 0, maxSteps: 30, costUsd, status: "running", log: [], createdAt: 1, updatedAt: 1 });
const squad = (over: Partial<Squad> = {}): Squad => ({
  id: "s",
  workspaceId: "/w",
  text: "t",
  tasks: [
    { id: "t1", name: "a", text: "A", goalId: "g1", status: "running" },
    { id: "t2", name: "b", text: "B", goalId: "g2", status: "done" },
    { id: "t3", name: "c", text: "C", status: "queued" },
  ],
  maxParallel: 3,
  costUsd: 0.5,
  status: "running",
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

test("하위 작업별 비용은 각 목표의 비용이고, 합계는 플래너·종합 비용까지 더한다", () => {
  const c = squadCosts(squad(), [goal("g1", 1.25), goal("g2", 0.75), goal("other", 9)]);
  expect(c.tasks).toEqual({ t1: 1.25, t2: 0.75, t3: 0 });
  expect(c.total).toBeCloseTo(2.5);
});

test("가장 나중에 만든 분업을 고르고, 목표가 속한 분업을 찾는다", () => {
  const list = [squad({ id: "old", createdAt: 1 }), squad({ id: "new", createdAt: 5 })];
  expect(latestSquad(list)?.id).toBe("new");
  expect(latestSquad(undefined)).toBeUndefined();
  expect(squadOfGoal(list, "g2")?.id).toBe("new");
  expect(squadOfGoal(list, "zzz")).toBeUndefined();
});
