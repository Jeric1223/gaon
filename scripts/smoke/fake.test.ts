import { expect, test } from "bun:test";
import { createFake, REPLY } from "./fake";

test("가짜 세션은 표를 답하고, 같은 세션의 기록을 안내문 없이 돌려준다", async () => {
  const { harness, history } = createFake();
  const session = harness.open({ harness: "claude", cwd: "/tmp", mcp: undefined, askPermission: async () => ({ allow: false }) });
  const events = await Array.fromAsync(session.send("안내문\n\n질문"));
  expect(events).toEqual([{ type: "text", text: REPLY }, { type: "done", sessionId: "smoke-1" }]);
  expect(await history!.has!("/tmp", "smoke-1")).toBe(true);
  expect((await history!.read("/tmp", "smoke-1", "안내문"))!.items[0]).toEqual({ type: "user", text: "질문" });
  expect(await history!.read("/tmp", "없음", "")).toBeNull();
});
