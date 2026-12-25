// 덩어리 버리기의 상태: diff가 준 표를 두고, 거부 이유를 남긴다.
import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { initialState, reduce, type LocalMsg } from "./store";

const run = (msgs: (ServerMsg | LocalMsg)[]) => msgs.reduce(reduce, initialState());
const refused: ServerMsg = { type: "git.discard", workspaceId: "/w", path: "a", error: "바뀌었습니다" };

test("diff의 버리기 표를 둔다", () => {
  const s = run([{ type: "git.diff", workspaceId: "/w", path: "a", diff: null, discard: { reason: "바이너리" } }]);
  expect(s.gitDiff["/w"]!.discard).toEqual({ reason: "바이너리" });
});

test("거부 이유는 다음에 누르거나 성공하면 지운다", () => {
  expect(run([refused]).discardError["/w"]).toEqual({ path: "a", error: "바뀌었습니다" });
  expect(run([refused, { type: "local.discard", workspaceId: "/w" }]).discardError).toEqual({});
  expect(run([refused, { type: "git.discard", workspaceId: "/w", path: "a" }]).discardError).toEqual({});
});
