import { beforeEach, expect, test } from "bun:test";
import type { ClientMsg, DbConnection } from "../../../shared/protocol";
import { bindDbSocket, busyOf, dbConnected, dbLabel, routeDb, treeKey, useDb } from "./store";

const conn: DbConnection = { id: "c1", name: "로컬", kind: "mysql", host: "h", port: 1, user: "u", database: "d", ssl: "off", readOnly: false, hasPassword: true };
let sent: ClientMsg[];
const T = "t";
const tab = () => useDb.getState().tabs[T]!;
const run = (i = 0) => tab().runs[i]!;
const lastRun = () => sent.filter((m) => m.type === "db.run").at(-1)!;
const result = (more = false, rows: (string | null)[][] = [["1"]]) => routeDb({ type: "db.result", tabId: T, runId: lastRun().runId, columns: ["a"], rows, more, ms: 3 });

beforeEach(() => {
  sent = [];
  bindDbSocket((m) => sent.push(m));
  useDb.setState({ connections: [conn], tabs: { [T]: { connId: "c1", sql: "SELECT 1", runs: [], shown: 0, queue: [] } }, tree: {}, form: null, confirmDanger: true });
  dbConnected(true);
});

test("문장들을 차례로 하나씩 실행하고, 확인했을 때만 confirmed를 보낸다", () => {
  useDb.getState().run(T, ["A", "B"], false);
  expect(sent).toEqual([{ type: "db.run", tabId: T, runId: expect.any(String) as never, connId: "c1", sql: "A" }]);
  // 도는 중에는 또 실행하지 않는다.
  useDb.getState().run(T, ["C"], false);
  expect(sent).toHaveLength(1);
  result();
  expect(lastRun().sql).toBe("B");
  result();
  expect(tab().runs.map((r) => [r.sql, r.status])).toEqual([["A", "done"], ["B", "done"]]);
  expect([tab().shown, busyOf(tab())]).toEqual([1, false]);
  useDb.getState().run(T, ["DROP"], true);
  expect(lastRun()).toMatchObject({ sql: "DROP", confirmed: true });
});

test("하나가 실패하면 뒤 문장은 실행하지 않고 알린다", () => {
  useDb.getState().run(T, ["A", "B", "C"], false);
  routeDb({ type: "db.error", tabId: T, runId: lastRun().runId, message: "syntax" });
  expect(sent).toHaveLength(1);
  expect(run()).toMatchObject({ status: "error", error: "syntax", note: "뒤의 문장 2개는 실행하지 않았습니다" });
  expect(tab().queue).toEqual([]);
});

test("전부 가져오기는 묶음을 이어 받아 더하고, 다시 실행하지 않는다", () => {
  useDb.getState().run(T, ["A"], false);
  result(true);
  useDb.getState().fetchAll(T);
  expect(busyOf(tab())).toBe(true);
  const { runId } = run();
  routeDb({ type: "db.rows", tabId: T, runId, rows: [["2"]], more: true });
  routeDb({ type: "db.rows", tabId: T, runId, rows: [["3"]], more: false });
  expect(sent.map((m) => m.type)).toEqual(["db.run", "db.more", "db.more"]);
  expect(run()).toMatchObject({ rows: [["1"], ["2"], ["3"]], more: false, loading: false });
});

test("가져오는 중에 취소하면 받은 행은 남기고, 묶음 사이에 닿은 취소도 서버에 알린다", () => {
  useDb.getState().run(T, ["A"], false);
  result(true);
  const { runId } = run();
  useDb.getState().fetchAll(T);
  useDb.getState().cancel(T);
  useDb.getState().cancel(T);
  expect(sent.filter((m) => m.type === "db.cancel")).toHaveLength(1);
  routeDb({ type: "db.rows", tabId: T, runId, rows: [["2"]], more: true });
  expect(sent.at(-1)).toEqual({ type: "db.cancel", tabId: T, runId });
  routeDb({ type: "db.rows", tabId: T, runId, rows: [], more: false, stopped: true });
  expect(run()).toMatchObject({ rows: [["1"], ["2"]], more: false, loading: false });
  expect(run().note).toContain("2행만 받고");
  // DB가 오류로 답해도 받은 행은 남는다.
  useDb.getState().run(T, ["A"], false);
  result(true);
  useDb.getState().fetchAll(T);
  useDb.getState().cancel(T);
  routeDb({ type: "db.error", tabId: T, runId: run().runId, message: "interrupted", cancelled: true });
  expect(run()).toMatchObject({ status: "done", rows: [["1"]], more: false });
  expect(run().error).toBeUndefined();
});

test("취소했는데 완료로 끝나면 결과를 보이고 뒤 문장은 실행하지 않는다", () => {
  useDb.getState().run(T, ["A", "B"], false);
  useDb.getState().cancel(T);
  routeDb({ type: "db.result", tabId: T, runId: lastRun().runId, columns: null, rows: [], more: false, ms: 1, affected: 1, cancelMissed: true });
  expect(sent.filter((m) => m.type === "db.run")).toHaveLength(1);
  expect(run().note).toBe("취소를 보냈지만 DB는 완료로 답했습니다 · 뒤의 문장 1개는 실행하지 않았습니다");
});

test("서버와 끊기면 도는 쿼리가 실행됐을 수 있다고 알리고, 다시 붙어도 저절로 실행하지 않는다", () => {
  useDb.getState().run(T, ["A", "B"], false);
  dbConnected(false);
  expect(run()).toMatchObject({ status: "error", note: expect.stringContaining("실행됐을 수도") as never });
  useDb.getState().run(T, ["C"], false);
  expect(tab().notice).toContain("실행하지 않았습니다");
  dbConnected(true);
  expect(sent.filter((m) => m.type === "db.run")).toHaveLength(1);
});

test("DB와 끊기면 탭에 알리고, 멈춰 둔 결과는 더 받을 수 없다", () => {
  useDb.getState().run(T, ["A"], false);
  result(true);
  routeDb({ type: "db.lost", tabId: T });
  expect(tab().notice).toContain("다시 접속");
  expect(run().more).toBe(false);
});

test("닫은 탭이나 지난 실행의 답은 버린다. 워크스페이스를 닫으면 SQL은 남는다", () => {
  useDb.getState().run(T, ["A"], false);
  const { runId } = lastRun();
  useDb.getState().suspend([T, "없음"]);
  expect(sent.at(-1)).toEqual({ type: "db.close", tabId: T });
  expect(tab()).toMatchObject({ connId: "c1", sql: "SELECT 1", runs: [] });
  routeDb({ type: "db.result", tabId: T, runId, columns: ["a"], rows: [], more: false, ms: 1 });
  expect(tab().runs).toEqual([]);
  useDb.getState().close(T);
  routeDb({ type: "db.lost", tabId: T });
  expect(useDb.getState().tabs).toEqual({});
});

test("접속을 고르면 목록을 읽고, 접속을 고치거나 지우면 그 목록을 버린다", () => {
  useDb.getState().choose(T, "c1");
  expect(sent).toEqual([{ type: "db.tree", connId: "c1" }]);
  routeDb({ type: "db.tree", connId: "c1", items: [{ name: "app" }] });
  useDb.getState().toggleTree("c1", "app");
  useDb.getState().toggleTree("c1", "app");
  useDb.getState().toggleTree("c1", "app");
  expect(sent.slice(1)).toEqual([{ type: "db.tree", connId: "c1", schema: "app" }]);
  routeDb({ type: "db.list", list: [conn] });
  expect(Object.keys(useDb.getState().tree)).toEqual([treeKey("c1"), treeKey("c1", "app")]);
  routeDb({ type: "db.list", list: [{ ...conn, host: "h2" }] });
  expect(useDb.getState().tree).toEqual({});
});

test("지난 요청의 답은 접속 창에 보이지 않는다. 탭 이름은 접속 이름이다", () => {
  useDb.getState().submitForm("test", conn, "pw");
  const first = sent.at(-1) as { requestId: string };
  useDb.getState().submitForm("save", conn, "", "c1");
  routeDb({ type: "db.form", requestId: first.requestId, error: "늦은 답" });
  expect(useDb.getState().form).toMatchObject({ busy: "save" });
  routeDb({ type: "db.form", requestId: (sent.at(-1) as { requestId: string }).requestId, saved: "c1" });
  expect(useDb.getState().form).toMatchObject({ saved: "c1" });
  expect([dbLabel(useDb.getState(), T), dbLabel(useDb.getState(), "x")]).toEqual(["로컬", "데이터베이스"]);
});

test("저장하는 것은 접속과 SQL뿐이다. 결과와 비밀번호는 저장하지 않는다", () => {
  useDb.getState().run(T, ["A"], false);
  result();
  useDb.getState().submitForm("save", conn, "CANARY-pw");
  const saved = useDb.persist.getOptions().partialize!(useDb.getState());
  expect(saved).toEqual({ confirmDanger: true, tabs: { [T]: { connId: "c1", sql: "SELECT 1" } } } as never);
  expect(JSON.stringify(useDb.getState())).not.toContain("CANARY");
});
