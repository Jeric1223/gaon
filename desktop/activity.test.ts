import { expect, test } from "bun:test";
import type { Goal } from "../shared/protocol";
import { GoalStore } from "../server/goal/store";
import { createActivity } from "./activity";
import { closeWarning, shouldHide } from "./closeGuard";

const setup = () => {
  const calls: string[] = [];
  let id = 0;
  return { calls, a: createActivity({ start: () => (calls.push("start"), ++id), stop: (x) => void calls.push(`stop ${x}`) }) };
};
const goal = (id: string, status: Goal["status"]) => ({ id, status }) as Goal;

test("창이 모르는 목표만 돌아도 잠자기를 막고, 창을 숨기고, 종료 전에 묻는다. 끝나면 푼다", async () => {
  const { a, calls } = setup();
  const goals = new GoalStore();
  goals.watchMoving(a.fromServer);
  a.fromWindow({ responding: 0, drafts: 0 });
  expect(calls).toEqual([]);
  await goals.put(goal("g", "running"));
  expect(calls).toEqual(["start"]);
  const state = { ...a.state(), terminals: 0 };
  expect(shouldHide(state.goals, false)).toBe(true);
  expect(closeWarning("quit", state)!.detail).toContain("진행 중인 목표 1개");
  await goals.put(goal("g", "done"));
  expect(calls).toEqual(["start", "stop 1"]);
  expect(closeWarning("quit", { ...a.state(), terminals: 0 })).toBeNull();
});

test("창이 아는 목표를 함께 보내도 서버가 센 수만 쓴다", async () => {
  const { a } = setup();
  const goals = new GoalStore();
  goals.watchMoving(a.fromServer);
  await goals.put(goal("open", "running"));
  await goals.put(goal("closed", "waiting-user"));
  a.fromWindow({ responding: 1, drafts: 2, goals: 1 } as Parameters<typeof a.fromWindow>[0]);
  expect(a.state()).toEqual({ responding: 1, drafts: 2, goals: 2 });
});

test("응답과 목표가 겹치면 한 번만 막고, 둘 다 끝나야 푼다. 이상한 값은 0으로 본다", () => {
  const { a, calls } = setup();
  a.fromServer(1);
  a.fromWindow({ responding: 1 });
  a.fromServer(0);
  expect(calls).toEqual(["start"]);
  a.fromWindow({ responding: "x", drafts: null });
  expect(calls).toEqual(["start", "stop 1"]);
  expect(a.state()).toEqual({ responding: 0, drafts: 0, goals: 0 });
});
