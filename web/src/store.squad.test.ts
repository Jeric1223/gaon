import { expect, test } from "bun:test";
import { initialState, reduce } from "./store";

test("분업 비교의 답을 작업별로 두고, 합치는 동안에는 보던 것을 남긴다", () => {
  const view = { branch: "gaon/one", into: "main", head: "h", tip: "t", tree: "r", files: [], diffs: [], conflicts: [] };
  let s = reduce(initialState(), { type: "local.squad.compare", squadId: "s", taskId: "a" });
  expect(s.squadCompare["s/a"]).toEqual({ busy: true });
  s = reduce(s, { type: "squad.compare", workspaceId: "/w", squadId: "s", taskId: "a", view });
  expect(s.squadCompare["s/a"]).toEqual({ view });
  s = reduce(s, { type: "local.squad.compare", squadId: "s", taskId: "a", keep: true });
  expect(s.squadCompare["s/a"]).toEqual({ view, busy: true });
  s = reduce(s, { type: "squad.compare", workspaceId: "/w", squadId: "s", taskId: "a", view, error: "거부" });
  expect(s.squadCompare["s/a"]).toEqual({ view, error: "거부" });
});
