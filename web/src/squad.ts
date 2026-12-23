import type { Goal, Squad } from "../../shared/protocol";

/** 하위 작업별 비용(각 목표의 비용)과 합계(플래너·종합 비용 포함). */
export function squadCosts(squad: Squad, goals: Goal[]): { tasks: Record<string, number>; total: number } {
  const byId = new Map(goals.map((g) => [g.id, g.costUsd]));
  const tasks = Object.fromEntries(squad.tasks.map((t) => [t.id, (t.goalId && byId.get(t.goalId)) || 0]));
  return { tasks, total: squad.costUsd + Object.values(tasks).reduce((a, b) => a + b, 0) };
}

/** 가장 나중에 만든 분업. */
export const latestSquad = (list: Squad[] | undefined): Squad | undefined => [...(list ?? [])].sort((a, b) => a.createdAt - b.createdAt).at(-1);

/** 그 목표가 하위 작업인 분업. */
export const squadOfGoal = (list: Squad[] | undefined, goalId: string): Squad | undefined => latestSquad((list ?? []).filter((s) => s.tasks.some((t) => t.goalId === goalId)));
