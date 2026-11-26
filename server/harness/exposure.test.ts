import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoadedPack, PackManifest } from "../../shared/pack";
import { openWorkspace, type Workspace } from "../workspace/workspace";
import { inspectMcpExposure } from "./exposure";

let tmp: string;
let dir: string;
const pack: LoadedPack = { dir: "", manifest: { id: "d", name: "D", description: "", onboarding: [], tabs: [], summary: [] } };

const tossMcp = (withCommit = true): PackManifest["mcp"] => ({
  toss: {
    command: "npx",
    args: ["-y", "@soehd0889/tossinvest-mcp"],
    tools: { toss_get_price: "read", toss_prepare_order: "prepare", ...(withCommit ? { toss_submit_prepared_order: "commit" as const } : {}) },
  },
});

const put = async (rel: string, content: string) => {
  const p = path.join(dir, rel);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, content);
};
const ws = (): Promise<Workspace> => openWorkspace(dir, pack);

beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "expo-"));
  dir = path.join(tmp, "ws");
  await mkdir(dir);
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

test(".mcp.json에 팩과 같은 토스 MCP가 등록돼 있으면 거부", async () => {
  await put(".mcp.json", JSON.stringify({ mcpServers: { toss: { command: "npx", args: ["-y", "@soehd0889/tossinvest-mcp"] } } }));
  const r = await inspectMcpExposure(await ws(), tossMcp());
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.reasons.join(" ")).toContain(".mcp.json");
});

test("이름을 바꿔 등록해도(같은 command+args) 거부", async () => {
  await put(".mcp.json", JSON.stringify({ mcpServers: { harmless: { command: "npx", args: ["-y", "@soehd0889/tossinvest-mcp"] } } }));
  expect((await inspectMcpExposure(await ws(), tossMcp())).ok).toBe(false);
});

test("args 순서·추가 인자가 달라도 같은 패키지면 거부", async () => {
  await put(".mcp.json", JSON.stringify({ mcpServers: { t: { command: "npx", args: ["@soehd0889/tossinvest-mcp", "--verbose", "-y"] } } }));
  expect((await inspectMcpExposure(await ws(), tossMcp())).ok).toBe(false);
});

test(".claude/settings.local.json의 mcpServers도 검사한다", async () => {
  await put(".claude/settings.local.json", JSON.stringify({ mcpServers: { toss: { command: "npx", args: ["-y", "@soehd0889/tossinvest-mcp"] } } }));
  const r = await inspectMcpExposure(await ws(), tossMcp());
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.reasons.join(" ")).toContain("settings.local.json");
});

test("게이트웨이(url 방식)만 있으면 통과", async () => {
  await put(".mcp.json", JSON.stringify({ mcpServers: { gateway: { type: "http", url: "http://127.0.0.1:1/mcp" } } }));
  expect(await inspectMcpExposure(await ws(), tossMcp())).toEqual({ ok: true });
});

test("관계없는 다른 MCP는 통과", async () => {
  await put(".mcp.json", JSON.stringify({ mcpServers: { other: { command: "npx", args: ["-y", "some-other-mcp"] } } }));
  expect((await inspectMcpExposure(await ws(), tossMcp())).ok).toBe(true);
});

test("같은 서버라도 선언에 commit 도구가 없으면 통과", async () => {
  await put(".mcp.json", JSON.stringify({ mcpServers: { toss: { command: "npx", args: ["-y", "@soehd0889/tossinvest-mcp"] } } }));
  expect((await inspectMcpExposure(await ws(), tossMcp(false))).ok).toBe(true);
});

test("설정 파일이 없으면 통과", async () => {
  expect((await inspectMcpExposure(await ws(), tossMcp())).ok).toBe(true);
});

test("팩에 mcp가 없으면 통과", async () => {
  expect((await inspectMcpExposure(await ws(), undefined)).ok).toBe(true);
});

test("깨진 JSON은 거부 (fail closed)", async () => {
  await put(".mcp.json", "{not json");
  const r = await inspectMcpExposure(await ws(), tossMcp());
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.reasons.join(" ")).toContain(".mcp.json");
});

test("깨진 settings 파일도 거부", async () => {
  await put(".claude/settings.json", "{");
  expect((await inspectMcpExposure(await ws(), tossMcp())).ok).toBe(false);
});

// I7: 버전 접미사나 다른 runner로 같은 패키지를 등록해도 같은 서버로 본다.
test("패키지에 @latest를 붙여도 거부", async () => {
  await put(".mcp.json", JSON.stringify({ mcpServers: { x: { command: "npx", args: ["-y", "@soehd0889/tossinvest-mcp@latest"] } } }));
  expect((await inspectMcpExposure(await ws(), tossMcp())).ok).toBe(false);
});

test("bunx 등 다른 runner로 같은 패키지를 등록해도 거부", async () => {
  await put(".mcp.json", JSON.stringify({ mcpServers: { x: { command: "bunx", args: ["@soehd0889/tossinvest-mcp"] } } }));
  expect((await inspectMcpExposure(await ws(), tossMcp())).ok).toBe(false);
});
