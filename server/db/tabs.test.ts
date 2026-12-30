import { beforeEach, expect, test } from "bun:test";
import type { DbClientMsg, DbConfig, DbServerMsg } from "../../shared/protocol";
import { type FakeDb, fakeDb } from "./fake.fixture";
import { DbConnectionStore } from "./store";
import { DbTabs } from "./tabs";

const PW = "CANARY-pw";
const config: DbConfig = { name: "로컬", kind: "mysql", host: "localhost", port: 3306, user: "root", database: "app", ssl: "off", readOnly: false };

let db: FakeDb, store: DbConnectionStore, sent: DbServerMsg[], tabs: DbTabs, vault: Map<string, string>, connId: string;
beforeEach(async () => {
  db = fakeDb();
  vault = new Map();
  store = new DbConnectionStore({ get: async (k) => vault.get(k), set: async (k, v) => void vault.set(k, v), delete: async (k) => void vault.delete(k) });
  sent = [];
  tabs = new DbTabs(store, (m) => sent.push(m), db.open);
  connId = await store.save(config, PW);
});

const last = <T extends DbServerMsg["type"]>(type: T) => sent.filter((m): m is Extract<DbServerMsg, { type: T }> => m.type === type).at(-1);
const run = (sql: string, runId = "r1", more: Partial<Extract<DbClientMsg, { type: "db.run" }>> = {}) => tabs.handle({ type: "db.run", tabId: "t", runId, connId, sql, ...more });
const until = async (ok: () => unknown) => {
  for (let i = 0; i < 100 && !ok(); i++) await Bun.sleep(5);
  expect(ok()).toBeTruthy();
};

test("같은 탭은 세션 하나를 이어 쓰고, 다른 탭은 따로 연다", async () => {
  await run("SELECT 1");
  await run("BEGIN", "r2");
  await tabs.handle({ type: "db.run", tabId: "other", runId: "r", connId, sql: "SELECT 1" });
  expect(db.sessions.map((s) => s.ran)).toEqual([["SELECT 1", "BEGIN"], ["SELECT 1"]]);
  expect(db.sessions[0]!.password).toBe(PW);
  expect(sent.find((m) => m.type === "db.result")).toMatchObject({ tabId: "t", runId: "r1", columns: ["id", "name"], rows: [["1", null], ["2", ""]], more: false });
});

test("500행만 보내고, 이어 받을 때 다시 실행하지 않는다", async () => {
  await run("SELECT rows 1200");
  expect(last("db.result")).toMatchObject({ more: true });
  expect(last("db.result")!.rows).toHaveLength(500);
  await tabs.handle({ type: "db.more", tabId: "t", runId: "r1", count: 600 });
  expect([last("db.rows")!.rows.length, last("db.rows")!.rows[0]![0], last("db.rows")!.more]).toEqual([600, "501", true]);
  await tabs.handle({ type: "db.more", tabId: "t", runId: "r1", count: 600 });
  expect([last("db.rows")!.rows.length, last("db.rows")!.more]).toEqual([100, false]);
  expect(db.sessions[0]!.ran).toHaveLength(1);
  // 다 받은 뒤에는 더 줄 것이 없다.
  await tabs.handle({ type: "db.more", tabId: "t", runId: "r1", count: 600 });
  expect(last("db.rows")).toMatchObject({ rows: [], more: false, stopped: true });
});

test("결과가 있는 쓰기는 끝까지 한 번만 실행하고 남은 행을 이어 준다", async () => {
  await run("INSERT INTO t VALUES (1) RETURNING rows 700");
  expect(last("db.result")!.rows).toHaveLength(500);
  expect(last("db.result")!.more).toBe(true);
  await tabs.handle({ type: "db.more", tabId: "t", runId: "r1", count: 5000 });
  expect([last("db.rows")!.rows.length, last("db.rows")!.more]).toEqual([200, false]);
  expect(db.sessions[0]!.ran).toHaveLength(1);
});

test("다음 쿼리를 돌리면 멈춰 둔 결과를 버린다. 오래 두어도 버리고 알린다", async () => {
  await run("SELECT rows 1200");
  await run("SELECT 1", "r2");
  expect(db.sessions[0]!.log).toEqual(["discard"]);
  await tabs.handle({ type: "db.more", tabId: "t", runId: "r1", count: 10 });
  expect(last("db.rows")).toMatchObject({ runId: "r1", stopped: true });
  tabs = new DbTabs(store, (m) => sent.push(m), db.open, 20);
  sent = [];
  await run("SELECT rows 1200", "r3");
  await until(() => last("db.rows"));
  expect(last("db.rows")).toEqual({ type: "db.rows", tabId: "t", runId: "r3", rows: [], more: false, stopped: true });
  expect(db.sessions[1]!.log).toEqual(["discard"]);
});

test("도는 중에 온 취소를 DB에 보내고, 같은 탭의 다른 실행은 받지 않는다", async () => {
  const going = run("SELECT slow");
  await until(() => db.sessions[0]?.ran.length);
  await run("SELECT 1", "r2");
  expect(last("db.error")).toMatchObject({ runId: "r2", message: expect.stringContaining("도는 중") });
  // 다른 실행의 취소는 듣지 않는다.
  await tabs.handle({ type: "db.cancel", tabId: "t", runId: "r2" });
  expect(db.sessions[0]!.log).toEqual([]);
  await tabs.handle({ type: "db.cancel", tabId: "t", runId: "r1" });
  await going;
  expect(db.sessions[0]!.log).toEqual(["cancel"]);
  expect(last("db.error")).toEqual({ type: "db.error", tabId: "t", runId: "r1", message: "Query execution was interrupted", cancelled: true });
  await run("SELECT 1", "r3");
  expect(last("db.result")).toMatchObject({ runId: "r3" });
  expect(db.sessions).toHaveLength(1);
});

test("접속하는 중에 취소하면 실행하지 않는다. 취소를 전하지 못하면 알린다", async () => {
  let ready = () => {};
  const slowOpen = new DbTabs(store, (m) => sent.push(m), async (c, p) => {
    await new Promise<void>((r) => (ready = r));
    return db.open(c, p);
  });
  const going = slowOpen.handle({ type: "db.run", tabId: "t", runId: "r1", connId, sql: "DELETE FROM t WHERE a = 1" });
  await Bun.sleep(10);
  await slowOpen.handle({ type: "db.cancel", tabId: "t", runId: "r1" });
  ready();
  await going;
  expect(db.sessions[0]!.ran).toEqual([]);
  expect(last("db.error")).toMatchObject({ cancelled: true });

  const stuck = run("SELECT slow");
  await until(() => db.sessions[1]?.ran.length);
  db.sessions[1]!.cancel = async () => {
    throw new Error("Too many connections");
  };
  await tabs.handle({ type: "db.cancel", tabId: "t", runId: "r1" });
  expect(last("db.notice")!.message).toContain("Too many connections");
  db.sessions[1]!.cut();
  await stuck;
});

test("쉬는 중에 끊기면 알리고 다음 실행 때 다시 접속한다", async () => {
  await run("SELECT 1");
  db.sessions[0]!.cut();
  await until(() => last("db.lost"));
  await run("SELECT 2", "r2");
  expect(db.sessions.map((s) => s.ran)).toEqual([["SELECT 1"], ["SELECT 2"]]);
});

test("도는 중에 끊기면 다시 실행하지 않고, 실행됐을 수 있다고 알린다", async () => {
  const going = run("UPDATE t SET a = 'slow' WHERE id = 1");
  await until(() => db.sessions[0]?.ran.length);
  db.sessions[0]!.cut();
  await going;
  expect(last("db.error")).toEqual({ type: "db.error", tabId: "t", runId: "r1", message: "Connection lost", lost: true });
  expect(last("db.lost")).toBeUndefined();
  expect(db.sessions).toHaveLength(1);
  await run("SELECT 1", "r2");
  expect(db.sessions).toHaveLength(2);
  expect(db.sessions[1]!.ran).toEqual(["SELECT 1"]);
});

test("확인하지 않은 위험한 쿼리는 보내지 않는다", async () => {
  await run("DELETE FROM t");
  expect(last("db.error")!.message).toContain("확인하지 않은 위험한 쿼리");
  await run("DROP TABLE t", "r2", { confirmed: "yes" as never });
  expect(db.sessions).toHaveLength(0);
  await run("DELETE FROM t", "r3", { confirmed: true });
  expect(db.sessions[0]!.ran).toEqual(["DELETE FROM t"]);
  expect(last("db.result")).toMatchObject({ columns: null, affected: 1 });
});

test("읽기 전용 접속에서는 읽기 전용을 푸는 문장을 보내지 않는다. 켜면 다음 실행부터 새 세션이다", async () => {
  await run("SELECT 1");
  await store.save({ ...config, readOnly: true }, "", connId);
  await run("START TRANSACTION READ WRITE", "r2");
  expect(last("db.error")!.message).toContain("읽기 전용");
  await run("SELECT 1", "r3");
  expect(db.sessions.map((s) => [s.config.readOnly, s.closed])).toEqual([[false, true], [true, false]]);
  expect(last("db.notice")!.message).toContain("새로 접속");
  // 이름만 바꾸면 그대로 쓴다.
  await store.save({ ...config, readOnly: true, name: "새 이름" }, "", connId);
  await run("SELECT 1", "r4");
  expect(db.sessions).toHaveLength(2);
});

test("탭을 닫으면 도는 쿼리를 중단하고 연결을 닫는다. 창이 끊기면 모두 닫는다", async () => {
  const going = run("SELECT slow");
  await until(() => db.sessions[0]?.ran.length);
  await tabs.handle({ type: "db.close", tabId: "t" });
  await going;
  expect([db.sessions[0]!.log, db.sessions[0]!.closed]).toEqual([["cancel"], true]);
  await run("SELECT rows 1200", "r2");
  await tabs.handle({ type: "db.run", tabId: "b", runId: "r", connId, sql: "SELECT 1" });
  await tabs.closeAll();
  expect(db.sessions.map((s) => s.closed)).toEqual([true, true, true]);
  expect(db.sessions[1]!.log).toEqual(["discard"]);
});

test("저장·시험·목록·삭제. 어떤 메시지에도 비밀번호가 없다", async () => {
  await tabs.handle({ type: "db.test", requestId: "q1", config, password: "CANARY-typed" });
  expect(last("db.form")).toEqual({ type: "db.form", requestId: "q1", version: "8.0-fake" });
  // 비우면 저장된 비밀번호로 시험한다.
  await tabs.handle({ type: "db.test", requestId: "q2", id: connId, config, password: "" });
  expect(db.sessions.map((s) => [s.password, s.closed])).toEqual([["CANARY-typed", true], [PW, true]]);
  await tabs.handle({ type: "db.save", requestId: "q3", config: { ...config, name: "둘째" }, password: "CANARY-2" });
  const saved = last("db.form")!.saved!;
  expect(last("db.list")!.list.map((c) => [c.name, c.hasPassword])).toEqual([["둘째", true], ["로컬", true]]);
  await run("SELECT 1");
  await tabs.handle({ type: "db.delete", id: connId });
  expect(last("db.list")!.list.map((c) => c.id)).toEqual([saved]);
  expect([...vault.values()]).toEqual(["CANARY-2"]);
  // 지운 접속을 쓰던 탭의 연결도 닫는다.
  expect(db.sessions.at(-1)!.closed).toBe(true);
  await run("SELECT 1", "r9");
  expect(last("db.error")!.message).toContain("저장된 접속이 없습니다");
  db.refuse = "Access denied for user 'root'@'localhost' (using password: YES)";
  await tabs.handle({ type: "db.test", requestId: "q4", config, password: "CANARY-typed" });
  expect(last("db.form")).toMatchObject({ requestId: "q4", error: db.refuse });
  expect(JSON.stringify(sent)).not.toContain("CANARY");
});

test("목록: 스키마, 테이블, 컬럼을 따로 짧게 접속해 읽는다. 실패는 그 자리에 알린다", async () => {
  await tabs.handle({ type: "db.tree", connId });
  expect(last("db.tree")).toEqual({ type: "db.tree", connId, items: [{ name: "app" }] });
  await tabs.handle({ type: "db.tree", connId, schema: "app" });
  expect(last("db.tree")!.items).toEqual([{ name: "people" }, { name: "people_v", view: true }]);
  await tabs.handle({ type: "db.tree", connId, schema: "app", table: "people" });
  expect(last("db.tree")).toEqual({ type: "db.tree", connId, schema: "app", table: "people", items: [{ name: "id", type: "int", pk: true }, { name: "name", type: "varchar(20)", nullable: true }] });
  expect(db.sessions.every((s) => s.closed)).toBe(true);
  db.refuse = "ECONNREFUSED";
  await tabs.handle({ type: "db.tree", connId, schema: "app" });
  expect(last("db.tree")).toEqual({ type: "db.tree", connId, schema: "app", error: "ECONNREFUSED" });
});

test("잘못된 메시지는 DB에 닿지 않고 거절한다", async () => {
  const bad: unknown[] = [
    { type: "db.run" },
    { type: "db.run", tabId: 1, runId: "r", connId, sql: "SELECT 1" },
    { type: "db.run", tabId: "t", runId: "", connId, sql: "SELECT 1" },
    { type: "db.run", tabId: "t", runId: "r", connId: {}, sql: "SELECT 1" },
    { type: "db.run", tabId: "t", runId: "r", connId, sql: 1 },
    { type: "db.run", tabId: "t", runId: "r", connId, sql: "  " },
    { type: "db.run", tabId: "t", runId: "r", connId, sql: "x".repeat(1_000_001) },
    { type: "db.run", tabId: "t", runId: "r", connId: "없음", sql: "SELECT 1" },
    { type: "db.more", tabId: "t", runId: "r", count: 0 },
    { type: "db.more", tabId: "t", runId: "r", count: 1e9 },
    { type: "db.cancel", tabId: "t" },
    { type: "db.close" },
    { type: "db.delete", id: "없음" },
    { type: "db.tree", connId, table: "t" },
    { type: "db.tree", connId, schema: 1 },
    { type: "db.save", requestId: "q", config: { ...config, port: "1" }, password: "" },
    { type: "db.test", requestId: "q", config, password: 1 },
    { type: "db.save", config, password: "" },
  ];
  for (const m of bad) {
    sent = [];
    await tabs.handle(m as DbClientMsg);
    expect([m, sent.some((x) => x.type === "error" || ("error" in x && x.error) || x.type === "db.error")]).toEqual([m, true]);
  }
  expect(db.sessions).toHaveLength(0);
});
