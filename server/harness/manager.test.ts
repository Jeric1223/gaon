import { expect, test } from "bun:test";
import { openSession } from "./manager";

const base = {
  cwd: "/tmp",
  gateway: { url: "http://127.0.0.1:1/mcp", headers: {}, allowedTools: [] },
  askPermission: async () => false,
};
const withCommit = { toss: { command: "npx", args: [], tools: { toss_submit_prepared_order: "commit" as const } } };

const first = async (s: ReturnType<typeof openSession>) => (await s.send("hi").next()).value;

test("commit 도구가 있는 팩에서 gemini는 거부", async () => {
  const ev = await first(openSession({ ...base, harness: "gemini", mcp: withCommit }));
  expect(ev).toMatchObject({ type: "error", kind: "refused" });
});

test("알 수 없는 하네스는 거부", async () => {
  const ev = await first(openSession({ ...base, harness: "nope", mcp: undefined }));
  expect(ev).toMatchObject({ type: "error", kind: "refused" });
});
