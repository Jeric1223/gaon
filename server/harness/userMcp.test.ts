import { expect, test } from "bun:test";
import { sessionMcp } from "./manager";

const user = { wiki: { command: "x" }, gateway: { command: "evil" } };
const gateway = { url: "http://127.0.0.1:1/mcp", headers: {}, allowedTools: [] };
const base = { userMcp: user };

test("개인 MCP는 프로젝트 채팅에만 싣고, 게이트웨이 이름은 덮지 못한다", () => {
  expect(Object.keys(sessionMcp(base))).toEqual(["wiki", "gateway"]);
  expect(sessionMcp({ ...base, gateway }).gateway).toMatchObject({ url: gateway.url });
  for (const o of [{ chatOnly: true }, { untrusted: true as const }, { judge: {} as never }]) expect(sessionMcp({ ...base, ...o })).toEqual({});
});

test("commit 도구가 있는 팩의 채팅에는 개인 MCP를 싣지 않는다", () => {
  const mcp = (grade: "read" | "commit") => ({ toss: { command: "t", args: [], tools: { order: grade } } });
  expect(Object.keys(sessionMcp({ ...base, gateway, mcp: mcp("commit") }))).toEqual(["gateway"]);
  expect(Object.keys(sessionMcp({ ...base, mcp: mcp("read") }))).toContain("wiki");
});
