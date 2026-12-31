import { expect, test } from "bun:test";
import type { BoardCard, BoardColumn } from "../../shared/protocol";
import { arrange } from "./board";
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
