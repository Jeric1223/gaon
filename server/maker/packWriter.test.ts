import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PackManifest } from "../../shared/pack";
import { loadPack } from "../packs/loader";
import { writePack } from "./packWriter";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "pw-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const base: PackManifest = { id: "p", name: "P", description: "d", onboarding: ["workspace"], tabs: [{ id: "t", title: "T", widgets: [{ type: "chat" }] }], summary: [] };
const withMcp = (tools: Record<string, "read" | "prepare" | "commit">): PackManifest => ({
  ...base, mcp: { srv: { command: "npx", args: ["x"], tools } },
});
const none = { commitTools: [], commands: [] };

test("MCP·commit이 없는 초안은 확인 없이 저장되고 loadPack을 통과한다", async () => {
  const dir = path.join(tmp, "p");
  await writePack(dir, base, none);
  expect((await loadPack(dir)).manifest).toEqual(base);
});

test("commit 도구가 있는데 confirmed.commitTools가 없으면 거부하고 아무것도 쓰지 않는다", async () => {
  const dir = path.join(tmp, "p");
  await expect(writePack(dir, withMcp({ submit: "commit" }), { commitTools: [], commands: ["npx"] })).rejects.toThrow("commit");
  await expect(readFile(path.join(dir, "pack.json"))).rejects.toThrow();
});

test("MCP command가 있는데 confirmed.commands가 없으면 거부한다", async () => {
  const dir = path.join(tmp, "p");
  await expect(writePack(dir, withMcp({ get: "read" }), { commitTools: [], commands: [] })).rejects.toThrow("command");
});

test("확인 목록이 초안과 다르면(모자라거나 다른 이름) 거부한다", async () => {
  const dir = path.join(tmp, "p");
  const draft = withMcp({ submit: "commit", buy: "commit" });
  await expect(writePack(dir, draft, { commitTools: ["submit"], commands: ["npx"] })).rejects.toThrow("commit");
  await expect(writePack(dir, draft, { commitTools: ["submit", "buy"], commands: ["node"] })).rejects.toThrow("command");
});

test("확인이 일치하면 저장되고 loadPack을 통과한다", async () => {
  const dir = path.join(tmp, "p");
  const draft = withMcp({ get: "read", submit: "commit" });
  await writePack(dir, draft, { commitTools: ["submit"], commands: ["npx"] });
  expect((await loadPack(dir)).manifest.mcp?.srv?.tools.submit).toBe("commit");
});

test("스키마를 어긴 초안(밖으로 나가는 경로)은 거부한다", async () => {
  const bad = { ...base, summary: [{ label: "x", source: "../../etc/passwd", key: "k" }] };
  await expect(writePack(path.join(tmp, "p"), bad, none)).rejects.toThrow();
});

test("이미 pack.json이 있는 폴더는 덮어쓰지 않는다", async () => {
  const dir = path.join(tmp, "p");
  await writePack(dir, base, none);
  await expect(writePack(dir, { ...base, name: "Other" }, none)).rejects.toThrow("이미");
});
