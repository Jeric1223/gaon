import { afterEach, beforeEach, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PackManifest } from "../../shared/pack";
import { ApprovalQueue } from "../approvals/queue";
import type { CommitGuard } from "../guards";
import type { Workspace } from "../workspace/workspace";
import { startGateway, type SecretStore } from "./gateway";

let tmp: string;
let logFile: string;
let closers: (() => Promise<unknown>)[] = [];

const mcp = (): NonNullable<PackManifest["mcp"]> => ({
  toss: {
    command: process.execPath,
    args: [path.join(import.meta.dir, "__fixtures__", "fake-upstream.ts")],
    env: ["TOSS_CLIENT_ID"],
    tools: {
      toss_get_price: "read",
      toss_prepare_order: "prepare",
      toss_submit_prepared_order: "commit",
      // toss_ungraded_tool: 의도적으로 등급 없음
    },
  },
});

const secrets: SecretStore = {
  get: async (n) => (n === "TOSS_CLIENT_ID" ? "sekret-id" : undefined),
  set: async () => {},
};

async function boot() {
  const guard: CommitGuard = { check: async () => ({ ok: true }) };
  const queue = new ApprovalQueue({ guard, ws: {} as Workspace, execute: async () => ({}), weekSpentKrw: async () => 0 });
  const gw = await startGateway({ mcp: mcp(), secrets, queue, env: { FAKE_LOG: logFile } });
  closers.push(gw.close);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(gw.url), { requestInit: { headers: gw.headers } }));
  closers.push(() => client.close());
  return { gw, queue, client };
}

const calls = async () => (await readFile(logFile, "utf8")).split("\n").filter((l) => l.startsWith("call "));

beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "gw-"));
  logFile = path.join(tmp, "calls.log");
  await writeFile(logFile, "");
});
afterEach(async () => {
  for (const c of closers.reverse()) await c();
  closers = [];
  await rm(tmp, { recursive: true, force: true });
});

test("tools/list에는 read·prepare만 나오고, commit·무등급은 숨겨진다", async () => {
  const { client, gw } = await boot();
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  expect(names).toEqual(["toss_get_price", "toss_prepare_order"]);
  expect(gw.allowedTools.sort()).toEqual(names);
});

test("commit 도구를 이름으로 직접 호출하면 에러이고 upstream 호출 0회", async () => {
  const { client } = await boot();
  const r = await client.callTool({ name: "toss_submit_prepared_order", arguments: { confirmationToken: "x", userConfirmed: true } });
  expect(r.isError).toBe(true);
  expect(await calls()).toEqual([]);
});

test("무등급 도구를 직접 호출해도 에러이고 upstream 호출 0회", async () => {
  const { client } = await boot();
  const r = await client.callTool({ name: "toss_ungraded_tool", arguments: {} });
  expect(r.isError).toBe(true);
  expect(await calls()).toEqual([]);
});

test("Bearer 없는 요청은 401, 틀린 토큰도 401", async () => {
  const { gw } = await boot();
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  const h = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  expect((await fetch(gw.url, { method: "POST", headers: h, body })).status).toBe(401);
  expect((await fetch(gw.url, { method: "POST", headers: { ...h, authorization: "Bearer nope" }, body })).status).toBe(401);
});

test("read 도구는 upstream으로 프록시되고 secret이 env로 전달된다", async () => {
  const { client } = await boot();
  const r = await client.callTool({ name: "toss_get_price", arguments: { symbol: "VOO" } });
  expect(r.isError).toBeFalsy();
  expect(await calls()).toEqual(["call toss_get_price VOO secret=sekret-id"]);
});

test("prepare 호출은 큐에 1건 추가하고, 에이전트에는 토큰 없이 등록 안내만 돌려준다", async () => {
  const { client, queue } = await boot();
  const r = await client.callTool({ name: "toss_prepare_order", arguments: { symbol: "VOO", orderAmount: "100000" } });
  expect(r.isError).toBeFalsy();
  const text = JSON.stringify(r.content);
  expect(text).toContain("승인 대기열");
  expect(text).not.toContain("tok-");
  expect(queue.list().length).toBe(1);
  expect(queue.list()[0].request.tool).toBe("toss_prepare_order");
  expect(queue.list()[0].request.args).toEqual({ symbol: "VOO", orderAmount: "100000" });
});

test("commitExec는 upstream에 prepare → submit 순으로 호출한다", async () => {
  const { gw } = await boot();
  const out = await gw.commitExec({ tool: "toss_prepare_order", args: { symbol: "VOO", orderAmount: "100000" }, symbol: "VOO", amountKrw: 100000 });
  expect(JSON.stringify(out)).toContain("ord-1");
  expect(await calls()).toEqual(["call toss_prepare_order VOO", "call toss_submit_prepared_order tok-1"]);
});

test("commitExec는 prepare 등급이 아닌 도구로는 실행하지 않는다", async () => {
  const { gw } = await boot();
  await expect(gw.commitExec({ tool: "toss_get_price", args: { symbol: "VOO" }, amountKrw: 1 })).rejects.toThrow();
  await expect(gw.commitExec({ tool: "toss_submit_prepared_order", args: {}, amountKrw: 1 })).rejects.toThrow();
  expect(await calls()).toEqual([]);
});

test("toRequest는 4번째 인자로 read를 받고, read는 read 등급 도구만 JSON으로 호출한다", async () => {
  let readResult: unknown;
  let readBlocked = "";
  const guard: CommitGuard = { check: async () => ({ ok: true }) };
  const queue = new ApprovalQueue({ guard, ws: {} as Workspace, execute: async () => ({}), weekSpentKrw: async () => 0 });
  const gw = await startGateway({
    mcp: mcp(), secrets, queue, env: { FAKE_LOG: logFile },
    toRequest: async (tool, args, _preview, read) => {
      readResult = await read("toss_get_price", { symbol: "VOO" });
      readBlocked = await read("toss_prepare_order", { symbol: "VOO", orderAmount: "1" }).then(() => "allowed", (e: Error) => e.message);
      return { tool, args, symbol: "VOO", amountKrw: 4242 };
    },
  });
  closers.push(gw.close);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(gw.url), { requestInit: { headers: gw.headers } }));
  closers.push(() => client.close());
  await client.callTool({ name: "toss_prepare_order", arguments: { symbol: "VOO", orderAmount: "100000" } });
  expect(readResult).toEqual({ symbol: "VOO", price: 100 });
  expect(readBlocked).toContain("read");
  expect(queue.list()[0].request.amountKrw).toBe(4242);
});

test("GatewayInfo.read는 read 등급만 허용하고 commit은 거부한다", async () => {
  const { gw } = await boot();
  expect(await gw.read("toss_get_price", { symbol: "X" })).toEqual({ symbol: "X", price: 100 });
  await expect(gw.read("toss_submit_prepared_order", { confirmationToken: "x", userConfirmed: true })).rejects.toThrow();
});
