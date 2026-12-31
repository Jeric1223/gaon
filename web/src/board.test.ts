import { expect, test } from "bun:test";
import type { BoardCard, BoardColumn } from "../../shared/protocol";
import { arrange, beforeOf, dropAction } from "./board";
import { initialState, reduce } from "./store";

const card = (id: string, column: BoardColumn, updatedAt: number, workspaceId = "/a"): BoardCard => ({ id, column, updatedAt, workspaceId, project: workspaceId, title: id, costUsd: 0, createdAt: 0 });

test("끝 열은 최근 20개만, 프로젝트로 거른 뒤에 센다", () => {
  const cards = [...Array.from({ length: 30 }, (_, i) => card(`a${i}`, "done", i)), card("b", "done", 0, "/b"), card("r", "running", 1, "/b")];
  expect(arrange(cards, "").done.map((c) => c.id)).toEqual(Array.from({ length: 20 }, (_, i) => `a${29 - i}`));
  const b = arrange(cards, "/b");
  expect([b.done.map((c) => c.id), b.running.map((c) => c.id)]).toEqual([["b"], ["r"]]);
});

test("끊기면 보드를 비우고, 다시 받은 것으로 통째로 바꾼다", () => {
  let s = reduce(initialState(), { type: "board", cards: [card("x", "running", 1)] });
  expect(s.board).toHaveLength(1);
  s = reduce(s, { type: "local.connected", connected: false });
  expect(s.board).toBeNull();
  s = reduce(s, { type: "board", cards: [card("y", "done", 2)] });
  expect(s.board!.map((c) => c.id)).toEqual(["y"]);
});

test("할 일은 받은 순서를 지키고, 아래로 끌면 그 카드 뒤로 간다", () => {
  const todos = ["a", "b", "c"].map((id, i) => ({ ...card(id, "todo", i), todo: true as const }));
  expect(arrange(todos, "").todo.map((c) => c.id)).toEqual(["a", "b", "c"]);
  expect([beforeOf(todos, "a", "b"), beforeOf(todos, "a", "c"), beforeOf(todos, "c", "a")]).toEqual(["c", undefined, "a"]);
});

test("놓는 열은 카드 상태에 맞는 동작이 되고, 못 하면 이유를 돌려준다", () => {
  const goal = (column: BoardColumn, status: BoardCard["status"], more: Partial<BoardCard> = {}) => ({ ...card("g", column, 1), goalId: "g", status, ...more });
  const act = (c: BoardCard, to: BoardColumn) => {
    const d = dropAction(c, to);
    return d === null ? null : "action" in d ? d.action : "no";
  };
  expect(act({ ...card("t", "todo", 1), todo: true }, "running")).toBe("start");
  expect(act({ ...card("t", "todo", 1), todo: true }, "done")).toBe("no");
  expect(act(goal("waiting", "paused"), "running")).toBe("resume");
  expect(act(goal("waiting", "waiting-user"), "running")).toBe("no");
  expect(act(goal("running", "running"), "waiting")).toBe("pause");
  expect(act(goal("running", "running"), "done")).toBe("stop");
  expect(act(goal("scheduled", "scheduled"), "done")).toBe("stop");
  expect(act(goal("done", "failed", { text: "글" }), "running")).toBe("start");
  // 성공한 목표와 분업 하위 작업(글이 없다)은 다시 시작하지 않는다.
  expect(act(goal("done", "done"), "running")).toBe("no");
  expect(act(goal("done", "stopped"), "running")).toBe("no");
  expect(act(goal("review", "done"), "done")).toBe("no");
  expect(act(goal("waiting", "paused", { missing: true }), "running")).toBe("no");
  expect(act(goal("running", "running"), "running")).toBeNull();
});
