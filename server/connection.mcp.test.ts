// 개인 MCP 설정 메시지가 Connection을 거치는 길.
import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ServerMsg } from "../shared/protocol";
import { Connection } from "./connection";
import { UserMcpStore } from "./userMcp";

test("개인 MCP를 켜고 끄며, 폰에서는 바꿀 수 없다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mcp-"));
  await writeFile(path.join(dir, ".claude.json"), JSON.stringify({ mcpServers: { wiki: { command: "x" } } }));
  const userMcp = new UserMcpStore(path.join(dir, "user-mcp.json"), path.join(dir, ".claude.json"));
  const sent: ServerMsg[] = [];
  const c = new Connection((m) => sent.push(m), {
    chatDir: path.join(dir, "no-chat"),
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => ({}) as never },
    startGateway: async () => ({}) as never,
    userMcp,
  });
  await c.handle({ type: "mcp.user.set", names: ["wiki"] });
  expect(sent.at(-1)).toEqual({ type: "mcp.user", servers: [{ name: "wiki", on: true }] });
  await c.handle({ type: "mcp.user.set", names: [] }, "phone");
  expect(sent.at(-1)).toMatchObject({ type: "error" });
  expect(userMcp.list()).toEqual([{ name: "wiki", on: true }]);
  await c.close();
  await rm(dir, { recursive: true, force: true });
});
