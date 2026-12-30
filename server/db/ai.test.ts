import { beforeEach, expect, test } from "bun:test";
import type { DbClientMsg, DbConfig, DbServerMsg } from "../../shared/protocol";
import { DbAi, type SqlWriter } from "./ai";
import { type FakeDb, fakeDb } from "./fake.fixture";
import { DbConnectionStore } from "./store";

const PW = "CANARY-pw";
const config: DbConfig = { name: "CANARY-name", kind: "mysql", host: "canary-host.internal", port: 3307, user: "canary_user", database: "app", ssl: "off", readOnly: false };

type Call = { prompt: string; signal: AbortSignal; onText: (s: string) => void; done: (answer: string) => void; fail: (e: Error) => void };
let db: FakeDb, store: DbConnectionStore, sent: DbServerMsg[], calls: Call[], ai: DbAi, connId: string;
const writer: SqlWriter = (prompt, o) => new Promise((done, fail) => calls.push({ prompt, ...o, done, fail }));

beforeEach(async () => {
  db = fakeDb();
  const vault = new Map<string, string>();
  store = new DbConnectionStore({ get: async (k) => vault.get(k), set: async (k, v) => void vault.set(k, v), delete: async (k) => void vault.delete(k) });
  sent = [];
  calls = [];
  ai = new DbAi(store, (m) => sent.push(m), writer, db.open);
  connId = await store.save(config, PW);
});

type Ask = Extract<DbClientMsg, { type: "db.ai.ask" }>;
const msg = (more: Partial<Ask> = {}): Ask => ({ type: "db.ai.ask", tabId: "t", requestId: "q1", connId, mode: "write", ask: "people의 이름", ...more });
const until = async (ok: () => unknown) => {
  for (let i = 0; i < 100 && !ok(); i++) await Bun.sleep(5);
  expect(ok()).toBeTruthy();
};

test("구조와 요청만 보내고, 비밀번호·호스트·사용자·접속 이름·행은 보내지 않는다", async () => {
  const done = ai.ask(msg({ mode: "fix", ask: "", sql: "SELECT nam FROM people", error: `Access denied for user 'canary_user'@'10.1.2.3' (${PW}) at canary-host.internal` }));
  await until(() => calls.length);
  const { prompt } = calls[0]!;
  for (const secret of [PW, "canary-host", "canary_user", "CANARY-name", "10.1.2.3", "3307"]) expect(prompt).not.toContain(secret);
  expect(prompt).toContain("app.people (id int PK, name varchar(20))");
  expect(prompt).toContain("SELECT nam FROM people");
  expect(prompt).toContain("MySQL");
  // 구조를 읽는 쿼리뿐이고 읽기 전용 세션이며 닫는다.
  expect(db.sessions).toHaveLength(1);
  expect(db.sessions[0]!.ran.every((s) => /information_schema/.test(s))).toBe(true);
  expect([db.sessions[0]!.config.readOnly, db.sessions[0]!.closed]).toEqual([true, true]);
  calls[0]!.done("```sql\nSELECT name FROM people\n```");
  await done;
  expect(sent.at(-1)).toEqual({ type: "db.ai.done", tabId: "t", requestId: "q1", sql: "SELECT name FROM people" });
});

test("조각을 그대로 전하고, 코드 블록이 없으면 설명이다", async () => {
  const done = ai.ask(msg({ mode: "edit", ask: "설명해 줘", sql: "SELECT 1" }));
  await until(() => calls.length);
  calls[0]!.onText("1을 ");
  calls[0]!.done("1을 읽습니다");
  await done;
  expect(sent).toEqual([
    { type: "db.ai.text", tabId: "t", requestId: "q1", delta: "1을 " },
    { type: "db.ai.done", tabId: "t", requestId: "q1", explain: "1을 읽습니다" },
  ]);
});

test("새 요청·멈춤·접속 삭제·종료는 앞의 것을 멈추고 늦은 답은 버린다", async () => {
  const stops = [() => void ai.ask(msg({ requestId: "q2" })), () => ai.stop("t"), () => ai.stopConn(connId), () => ai.closeAll()];
  for (const stop of stops) {
    calls = [];
    const done = ai.ask(msg());
    await until(() => calls.length);
    const first = calls[0]!;
    stop();
    expect(first.signal.aborted).toBe(true);
    sent = [];
    first.onText("늦음");
    first.done("```sql\nSELECT 1\n```");
    await done;
    expect(sent.filter((m) => "requestId" in m && m.requestId === "q1")).toEqual([]);
    ai.closeAll();
  }
});

test("다른 탭의 요청은 서로 멈추지 않는다", async () => {
  void ai.ask(msg());
  void ai.ask(msg({ tabId: "u" }));
  await until(() => calls.length === 2);
  expect(calls.map((c) => c.signal.aborted)).toEqual([false, false]);
  ai.closeAll();
});

test("길이를 넘거나 모양이 이상하면 부르지 않는다", async () => {
  const bad: Partial<Ask>[] = [{ ask: "a".repeat(2001) }, { ask: "  " }, { mode: "edit", sql: "a".repeat(20_001) }, { mode: "edit", sql: undefined }, { mode: "fix", sql: "x", error: "e".repeat(4001) }, { mode: "drop" as never }, { ask: 1 as never }];
  for (const over of bad) {
    sent = [];
    await ai.ask(msg(over));
    expect(sent).toMatchObject([{ type: "db.ai.error", requestId: "q1" }]);
  }
  expect([calls.length, db.sessions.length]).toEqual([0, 0]);
});

test("실패하면 이유를 알리고, 대상 스키마가 없으면 이름을 적어 달라고 한다", async () => {
  const done = ai.ask(msg());
  await until(() => calls.length);
  calls[0]!.fail(new Error("로그인이 필요합니다"));
  await done;
  expect(sent.at(-1)).toEqual({ type: "db.ai.error", tabId: "t", requestId: "q1", message: "로그인이 필요합니다" });
  await ai.ask(msg({ connId: await store.save({ ...config, database: "" }, PW) }));
  expect(sent.at(-1)).toMatchObject({ type: "db.ai.error", message: expect.stringContaining("데이터베이스(스키마) 이름") });
});
