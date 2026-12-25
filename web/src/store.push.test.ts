// push 상태: 진행 중 → 결과, 연결이 끊기면 비운다.
import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { initialState, reduce, type LocalMsg } from "./store";

const run = (msgs: (ServerMsg | LocalMsg)[]) => msgs.reduce(reduce, initialState());
const start: LocalMsg = { type: "local.git.push", workspaceId: "/w", branch: "feat" };

test("push는 답이 올 때까지 진행 중이고, 결과나 이유를 가지와 함께 둔다", () => {
  expect(run([start]).pushBox["/w"]).toEqual({ branch: "feat", busy: true });
  expect(run([start, { type: "git.push", workspaceId: "/w", branch: "feat", done: { remote: "origin", upstreamSet: true } }]).pushBox["/w"]).toEqual({ branch: "feat", done: { remote: "origin", upstreamSet: true } });
  expect(run([start, { type: "git.push", workspaceId: "/w", branch: "feat", error: "거부" }]).pushBox["/w"]).toEqual({ branch: "feat", error: "거부" });
});

test("연결이 끊기면 진행 중 표시를 남기지 않는다", () => {
  expect(run([start, { type: "local.connected", connected: false }]).pushBox).toEqual({});
});
