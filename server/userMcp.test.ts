import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { UserMcpStore } from "./userMcp";

test("고른 이름만 저장하고, 설정은 Claude 파일에서 읽으며, 목록에는 비밀값이 없다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mcp-"));
  const claude = path.join(dir, ".claude.json");
  const file = path.join(dir, "gaon", "user-mcp.json");
  const store = new UserMcpStore(file, claude);
  expect([store.list(), store.selected()]).toEqual([[], {}]);

  await writeFile(claude, JSON.stringify({ mcpServers: { wiki: { type: "http", url: "https://example.test/mcp" }, cli: { command: "x", env: { TOKEN: "CANARY" } } } }));
  expect(store.list()).toEqual([{ name: "wiki", on: false }, { name: "cli", on: false }]);
  await store.set(["cli", "cli", "없는 서버"]);
  expect(await readFile(file, "utf8")).toBe('{"names":["cli"]}');
  expect(JSON.stringify(store.list())).not.toContain("CANARY");
  expect(store.selected()).toEqual({ cli: { command: "x", env: { TOKEN: "CANARY" } } } as never);
  await expect(store.set("cli")).rejects.toThrow();
  await rm(dir, { recursive: true, force: true });
});
