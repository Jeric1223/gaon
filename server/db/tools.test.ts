// MCP 서버를 실제 클라이언트로 열어 도구 목록과 결과, 화면에 남길 첫 줄을 확인한다.
import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { forMac } from "../phone/view";
import type { OpenDb } from "./driver";
import { fakeDb } from "./fake.fixture";
import { DbReader, READ_LIMITS } from "./reader";
import { callDbTool, dbToolServer } from "./tools";

test("도구는 네 개이고 긴 결과의 상한을 알리며, 구조·조회·제안이 답한다", async () => {
  const db = fakeDb();
  const config = { name: "로컬", kind: "mysql" as const, host: "h", port: 1, user: "u", database: "app", ssl: "off" as const, readOnly: false };
  const server = dbToolServer({ refuse: () => undefined, allowed: async () => [{ id: "c1", config }], password: async () => "pw", reader: new DbReader(db.open) });
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" });
  await Promise.all([server.instance.connect(far), client.connect(near)]);
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual(["list_connections", "describe", "query", "suggest_sql"]);
  expect(tools.find((t) => t.name === "query")!._meta).toMatchObject({ "anthropic/maxResultSizeChars": 120_000 });
  const call = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })).content as { text: string }[]).map((c) => c.text).join("\n");
  expect(await call("list_connections")).toContain("로컬 (MySQL, 데이터베이스 app)");
  expect(await call("describe")).toContain("app.people (id int PK, name varchar(20))");
  const suggested = await call("suggest_sql", { sql: "DELETE FROM people" });
  expect(suggested).toContain("실행은 하지 않았고");
  expect(db.sessions.flatMap((s) => s.ran).some((s) => s.includes("DELETE"))).toBe(false);
  const output = await call("query", { sql: "SELECT 1" });
  const shown = forMac({ type: "chat.event", workspaceId: "w", chatId: "c", event: { type: "tool", id: "1", name: "", status: "completed", output } });
  expect(shown).toMatchObject({ event: { db: { connId: "c1", name: "로컬", rows: 2 } } });
  expect(JSON.stringify(shown)).not.toContain("<자료>");
  await client.close();
});

test("구조 보기도 시간 초과·중단 신호·stopAll에서 쿼리를 취소하고 세션을 닫는다", async () => {
  const config = { name: "로컬", kind: "mysql" as const, host: "h", port: 1, user: "u", database: "app", ssl: "off" as const, readOnly: false };
  const stops: [number, (r: DbReader, c: AbortController) => void, string][] = [
    [20, () => {}, "0.02초가 지나"],
    [30_000, (_r, c) => c.abort(), "응답을 멈춰"],
    [30_000, (r) => r.stopAll(), "응답을 멈춰"],
  ];
  for (const [ms, stop, why] of stops) {
    const db = fakeDb();
    // 테이블을 읽는 쿼리가 취소할 때까지 돈다.
    const slow: OpenDb = async (c, p) => {
      const s = await db.open(c, p);
      const execute = s.execute.bind(s);
      s.execute = (sql, limit, params) => execute(sql.startsWith("/* gaon:tables */") ? "slow" : sql, limit, params);
      return s;
    };
    const reader = new DbReader(slow, { ...READ_LIMITS, ms });
    const abort = new AbortController();
    const got = callDbTool({ refuse: () => undefined, allowed: async () => [{ id: "c1", config }], password: async () => "pw", reader }, "describe", {}, abort.signal);
    await Bun.sleep(5);
    stop(reader, abort);
    const r = await Promise.race([got, Bun.sleep(500).then(() => undefined)]);
    expect(r?.isError).toBe(true);
    expect(r!.content.map((c) => c.text).join("\n")).toContain(why);
    expect([db.sessions[0]!.log, db.sessions[0]!.closed]).toEqual([["cancel"], true]);
  }
});
