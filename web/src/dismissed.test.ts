import { beforeEach, expect, test } from "bun:test";
import type { Goal, Squad } from "../../shared/protocol";
import { shownSquad, useDismissed } from "./dismissed";

const goal = (id: string, status: Goal["status"], workspaceId = "/a") => ({ id, status, workspaceId }) as Goal;
const squad = (id: string, status: Squad["status"], createdAt: number, workspaceId = "/a") => ({ id, status, createdAt, workspaceId }) as Squad;
const state = () => useDismissed.getState();
const shown = (list: Squad[]) => shownSquad(list, state().opened["/a"], state().squads)?.id;

beforeEach(() => useDismissed.setState({ goals: {}, squads: {}, opened: {} }));

test("끝나지 않은 것은 닫을 수 없다", () => {
  for (const s of ["scheduled", "running", "deciding", "waiting-user", "paused"] as const) state().closeGoal(goal(s, s));
  for (const s of ["planning", "awaiting-approval", "running", "judging", "paused"] as const) state().closeSquad(squad(s, s, 1));
  expect(state().goals).toEqual({});
  expect(state().squads).toEqual({});
  for (const s of ["done", "stopped", "failed"] as const) state().closeGoal(goal(s, s));
  for (const s of ["done", "partial", "stopped", "failed"] as const) state().closeSquad(squad(s, s, 1));
  expect(Object.keys(state().goals)).toHaveLength(3);
  expect(Object.keys(state().squads)).toHaveLength(4);
});

test("최신 분업을 닫아도 전의 분업이 대신 나오지 않고, 새 분업은 나온다", () => {
  const list = [squad("s1", "done", 1), squad("s2", "done", 2)];
  state().closeSquad(list[1]!);
  expect(shown(list)).toBeUndefined();
  expect(shown([...list, squad("s3", "awaiting-approval", 3)])).toBe("s3");
});

test("다시 연 전의 분업은 새 분업이 생기면 물러난다", () => {
  const list = [squad("s1", "done", 1), squad("s2", "done", 2)];
  state().closeSquad(list[0]!);
  state().closeSquad(list[1]!);
  state().reopenSquad(list[0]!, "s2");
  expect(shown(list)).toBe("s1");
  expect(shown([...list, squad("s3", "running", 3)])).toBe("s3");
  state().closeSquad(list[0]!);
  expect(shown(list)).toBeUndefined();
});

test("다시 돌기 시작하면 닫음을 푼다", () => {
  state().closeGoal(goal("g", "done"));
  state().closeSquad(squad("s", "partial", 1));
  state().sync({ type: "goal.update", goal: goal("g", "running") });
  state().sync({ type: "squad.update", squad: squad("s", "running", 1) });
  expect(state().goals).toEqual({});
  expect(state().squads).toEqual({});
});

test("목록을 받은 폴더의 없는 id만 지운다", () => {
  state().closeGoal(goal("here", "done"));
  state().closeGoal(goal("lost", "done"));
  state().closeGoal(goal("other", "done", "/b"));
  state().closeSquad(squad("sq", "done", 1));
  // 목록을 받기 전이나 다른 종류의 메시지로는 지우지 않는다.
  state().sync({ type: "goal.update", goal: goal("new", "done") });
  expect(Object.keys(state().goals)).toEqual(["here", "lost", "other"]);
  state().sync({ type: "goal.list", workspaceId: "/a", goals: [goal("here", "done")] });
  expect(Object.keys(state().goals)).toEqual(["here", "other"]);
  expect(Object.keys(state().squads)).toEqual(["sq"]);
  state().sync({ type: "squad.list", workspaceId: "/a", squads: [] });
  expect(state().squads).toEqual({});
});
