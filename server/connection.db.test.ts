// DB 메시지가 Connection을 거치는 길. 가짜 DB를 쓴다.
import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import { fakeDb } from "./db/fake.fixture";
import { DbConnectionStore } from "./db/store";
import { phoneCommand } from "./phone/command";

async function setup(over: Partial<ConnectionDeps> = {}) {
  const vault = new Map<string, string>();
  const dbs = new DbConnectionStore({ get: async (k) => vault.get(k), set: async (k, v) => void vault.set(k, v), delete: async (k) => void vault.delete(k) });
  const connId = await dbs.save({ name: "로컬", kind: "postgres", host: "localhost", port: 5432, user: "u", database: "app", ssl: "off", readOnly: false }, "pw");
  const db = fakeDb();
  const sent: ServerMsg[] = [];
  const c = new Connection((m) => sent.push(m), {
    chatDir: path.join(tmpdir(), "no-chat"),
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => ({}) as never },
    startGateway: async () => ({}) as never,
    dbs,
    openDb: db.open,
    ...over,
  });
  return { c, db, sent, connId };
}
const until = async (ok: () => unknown) => {
  for (let i = 0; i < 100 && !ok(); i++) await Bun.sleep(5);
  expect(ok()).toBeTruthy();
};

test("쿼리가 도는 중에도 handle은 바로 풀려 취소 메시지가 처리된다", async () => {
  const { c, db, sent, connId } = await setup();
  await c.handle({ type: "db.run", tabId: "t", runId: "r", connId, sql: "SELECT slow" });
  await until(() => db.sessions[0]?.ran.length);
  await c.handle({ type: "db.cancel", tabId: "t", runId: "r" });
  await until(() => sent.some((m) => m.type === "db.error"));
  expect(sent.find((m) => m.type === "db.error")).toMatchObject({ cancelled: true });
  await c.close();
});

test("창의 연결이 끊기면 DB 연결도 닫는다", async () => {
  const { c, db, sent, connId } = await setup();
  await c.handle({ type: "db.run", tabId: "t", runId: "r", connId, sql: "SELECT 1" });
  await until(() => sent.some((m) => m.type === "db.result"));
  await c.close();
  expect(db.sessions[0]!.closed).toBe(true);
});

test("폰·봇에서 온 DB 메시지는 두 곳에서 모두 거부한다", async () => {
  const { c, db, sent, connId } = await setup();
  const all = [
    { type: "db.list" },
    { type: "db.run", tabId: "t", runId: "r", connId, sql: "SELECT 1" },
    { type: "db.save", requestId: "q", config: {}, password: "" },
    { type: "db.test", requestId: "q", config: {}, password: "" },
    { type: "db.delete", id: connId },
    { type: "db.tree", connId },
    { type: "db.more", tabId: "t", runId: "r", count: 1 },
    { type: "db.cancel", tabId: "t", runId: "r" },
    { type: "db.close", tabId: "t" },
    { type: "db.ai.ask", tabId: "t", requestId: "q", connId, mode: "write", ask: "x" },
    { type: "db.ai.stop", tabId: "t" },
  ] as never[];
  for (const m of all) {
    sent.length = 0;
    await c.handle(m, "phone");
    expect(sent).toEqual([{ type: "error", message: "폰에서 쓸 수 없는 명령입니다" }]);
    expect(() => phoneCommand(m, { control: true, terminal: true, changes: true } as never)).toThrow();
  }
  expect(db.sessions).toHaveLength(0);
  await c.close();
});

test("DB를 붙이지 않은 서버는 거부한다", async () => {
  const { c, sent } = await setup({ dbs: undefined });
  await c.handle({ type: "db.list" });
  expect(sent).toEqual([{ type: "error", message: "데이터베이스를 쓸 수 없는 서버입니다" }]);
  await c.close();
});

test("탭을 닫거나 창의 연결이 끊기면 AI 요청을 멈춘다. writer가 없으면 이유를 알린다", async () => {
  const signals: AbortSignal[] = [];
  const { c, connId } = await setup({ sqlWriter: (_p, o) => (signals.push(o.signal), new Promise<string>(() => {})), openDb: fakeDb().open });
  const ask = (tabId: string) => c.handle({ type: "db.ai.ask", tabId, requestId: "q", connId, mode: "write", ask: "app" });
  await ask("t");
  await until(() => signals.length === 1);
  await c.handle({ type: "db.close", tabId: "t" });
  expect(signals[0]!.aborted).toBe(true);
  await ask("u");
  await until(() => signals.length === 2);
  await c.close();
  expect(signals[1]!.aborted).toBe(true);
  const none = await setup();
  await none.c.handle({ type: "db.ai.ask", tabId: "t", requestId: "q", connId: none.connId, mode: "write", ask: "x" });
  expect(none.sent).toMatchObject([{ type: "db.ai.error", requestId: "q" }]);
  await none.c.close();
});
