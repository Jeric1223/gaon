import { beforeEach, expect, test } from "bun:test";
import type { ClientMsg, DbConnection } from "../../../shared/protocol";
import { applyAnswer, openAsk, sendAsk, setAskText, useDbAi } from "./ai";
import { bindDbSocket, dbConnected, routeDb, useDb } from "./store";

const conn: DbConnection = { id: "c1", name: "로컬", kind: "mysql", host: "h", port: 1, user: "u", database: "d", ssl: "off", readOnly: false, hasPassword: true };
let sent: ClientMsg[];
const T = "t";
const ask = () => useDbAi.getState().asks[T]!;
const asked = () => sent.filter((m) => m.type === "db.ai.ask").at(-1)!;
const at = (doc: string, from = 0, to = from) => ({ doc, from, to, kind: "mysql" as const });
const start = (text = "이름", doc = "") => {
  openAsk(T);
  setAskText(T, text);
  sendAsk(T, "c1", at(doc));
};
const done = (requestId: string, sql = "SELECT 2") => routeDb({ type: "db.ai.done", tabId: T, requestId, sql });

beforeEach(() => {
  sent = [];
  bindDbSocket((m) => sent.push(m));
  useDb.setState({ connections: [conn], tabs: { [T]: { connId: "c1", sql: "SELECT 1", runs: [], shown: 0, queue: [] } }, tree: {}, form: null });
  useDbAi.setState({ asks: {} });
  dbConnected(true);
});

test("선택이 없으면 새로, 있으면 선택한 글만 보낸다. 답은 편집기와 저장된 SQL을 바꾸지 않는다", () => {
  start("이름", "SELECT secret");
  expect(asked()).toEqual({ type: "db.ai.ask", tabId: T, requestId: expect.any(String) as never, connId: "c1", mode: "write", ask: "이름" });
  routeDb({ type: "db.ai.text", tabId: T, requestId: asked().requestId, delta: "SEL" });
  expect(ask().preview).toBe("SEL");
  done(asked().requestId);
  expect([ask().status, ask().answer?.sql, useDb.getState().tabs[T]!.sql]).toEqual(["done", "SELECT 2", "SELECT 1"]);
  sendAsk(T, "c1", at("SELECT a; SELECT b", 10, 18));
  expect(asked()).toMatchObject({ mode: "edit", sql: "SELECT b" });
});

test("늦은 답은 버린다: 새 요청, 닫기, 접속 바꾸기, 탭 닫기", () => {
  start();
  const first = asked().requestId;
  sendAsk(T, "c1", at(""));
  done(first);
  expect(ask().status).toBe("running");
  useDb.getState().choose(T, "c2");
  expect(useDbAi.getState().asks[T]).toBeUndefined();
  expect(sent.filter((m) => m.type === "db.ai.stop")).toHaveLength(1);
  done(asked().requestId);
  expect(useDbAi.getState().asks[T]).toBeUndefined();
  start();
  useDb.getState().close(T);
  expect(useDbAi.getState().asks[T]).toBeUndefined();
});

test("연결이 끊기면 멈추고 요청 글을 남긴다. 늦은 답은 버린다", () => {
  start("이름");
  const id = asked().requestId;
  dbConnected(false);
  expect(ask()).toMatchObject({ status: "error", ask: "이름", message: "가온 서버와 연결이 끊겼습니다" });
  done(id);
  expect(ask().status).toBe("error");
});

test("넣기: 선택이 없었으면 커서 자리, 있었으면 그 글을 바꾸고, 달라졌으면 덮어쓰지 않는다", () => {
  expect(applyAnswer("ab", undefined, "X", 1, "mysql")).toEqual({ from: 1, to: 1, insert: "\nX\n" });
  expect(applyAnswer("", undefined, "X", 0, "mysql")).toEqual({ from: 0, to: 0, insert: "X" });
  const target = { from: 0, text: "SELECT a" };
  expect(applyAnswer("SELECT a;", target, "X", 0, "mysql")).toEqual({ from: 0, to: 8, insert: "X" });
  expect(applyAnswer("-- 앞\nSELECT a;", target, "X", 0, "mysql")).toEqual({ from: 5, to: 13, insert: "X" });
  expect(applyAnswer("SELECT b;", target, "X", 0, "mysql")).toBeNull();
  expect(applyAnswer("-- \nSELECT a; SELECT a;", target, "X", 0, "mysql")).toBeNull();
});

test("AI로 고치기는 실패한 문장이 하나만 있을 때 그것을 바꾼다", () => {
  openAsk(T, { sql: "SELECT bad", error: "e".repeat(5000) });
  sendAsk(T, "c1", at("SELECT 1;\nSELECT bad;", 3));
  expect(asked()).toMatchObject({ mode: "fix", ask: "", sql: "SELECT bad" });
  expect((asked() as { error: string }).error).toHaveLength(4000);
  expect(ask().target).toEqual({ from: 10, text: "SELECT bad", statement: true });
  // 문장에 덧붙였으면 다른 문장이다.
  expect(applyAnswer("SELECT 1;\nSELECT bad WHERE 1;", ask().target, "X", 0, "mysql")).toBeNull();
  sendAsk(T, "c1", at("SELECT bad; SELECT bad;"));
  expect(ask().target).toBeUndefined();
});

test("취소와 연결 끊김은 lost·cancelled로 남아 고치기를 보이지 않는다", () => {
  useDb.getState().run(T, ["A"], false);
  const run = sent.filter((m) => m.type === "db.run").at(-1)!;
  routeDb({ type: "db.error", tabId: T, runId: run.runId, message: "gone", lost: true });
  expect(useDb.getState().tabs[T]!.runs[0]).toMatchObject({ status: "error", lost: true });
});
