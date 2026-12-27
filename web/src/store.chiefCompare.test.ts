import { expect, test } from "bun:test";
import type { SquadCompare } from "../../shared/protocol";
import { initialState, reduce } from "./store";

const view = { branch: "gaon/chief-1", into: "main", head: "h", tip: "t", tree: "r", files: [], diffs: [], conflicts: [] } as SquadCompare;

test("비서 목표의 비교는 목표마다 따로 두고, 합치는 동안에는 보던 내용을 두며, 끊기면 버린다", () => {
  let s = reduce(initialState(), { type: "local.chief.compare", goalId: "a" });
  expect(s.chiefCompare).toEqual({ a: { busy: true } });
  s = reduce(s, { type: "chief.compare", goalId: "a", view });
  s = reduce(s, { type: "chief.compare", goalId: "b", error: "없는 목표" });
  expect(s.chiefCompare).toEqual({ a: { view }, b: { error: "없는 목표" } });
  s = reduce(s, { type: "local.chief.compare", goalId: "a", keep: true });
  expect(s.chiefCompare.a).toEqual({ view, busy: true });
  s = reduce(s, { type: "chief.compare", goalId: "a", view, notice: "main에 합쳤습니다" });
  expect(s.chiefCompare.a).toEqual({ view, notice: "main에 합쳤습니다" });
  expect(reduce(s, { type: "local.connected", connected: false }).chiefCompare).toEqual({});
});
