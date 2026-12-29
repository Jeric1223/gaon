import { expect, test } from "bun:test";
import { type DbKind, dangerOf, isRead, maskSql, splitSql, statementAt, unlocksReadOnly } from "./sql";

const texts = (sql: string, kind: DbKind) => splitSql(sql, kind).map((s) => s.text);
const both: DbKind[] = ["mysql", "postgres"];

test("가려도 길이와 줄은 그대로다", () => {
  const sql = "SELECT 'a;b' -- c;\n, \"x;\" /* ; */";
  for (const k of both) {
    const m = maskSql(sql, k);
    expect(m.length).toBe(sql.length);
    expect(m.indexOf("\n")).toBe(sql.indexOf("\n"));
    expect(m).not.toContain(";");
  }
});

test("문자열·주석 안의 세미콜론에서는 자르지 않는다", () => {
  for (const k of both) {
    expect(texts("SELECT 'a;b'; SELECT 2", k)).toEqual(["SELECT 'a;b'", "SELECT 2"]);
    expect(texts("SELECT 'it''s;'; SELECT 2;", k)).toEqual(["SELECT 'it''s;'", "SELECT 2"]);
    expect(texts("SELECT 1 -- x; y\n; SELECT 2", k)).toEqual(["SELECT 1 -- x; y", "SELECT 2"]);
    expect(texts("SELECT 1 /* ; */; SELECT 2", k)).toEqual(["SELECT 1 /* ; */", "SELECT 2"]);
    expect(texts("SELECT \"a;b\"; SELECT 2", k)).toEqual(["SELECT \"a;b\"", "SELECT 2"]);
    expect(texts(" ;; \n -- 주석뿐;\n ; ", k)).toEqual([]);
    // 닫지 않은 것은 끝까지다.
    expect(texts("SELECT 'a; SELECT 2", k)).toEqual(["SELECT 'a; SELECT 2"]);
  }
});

test("MySQL: 역슬래시, 백틱, #, --1, 실행 주석", () => {
  expect(texts("SELECT 'a\\';b'; SELECT 2", "mysql")).toEqual(["SELECT 'a\\';b'", "SELECT 2"]);
  expect(texts("SELECT `a;b` # c;\n; SELECT 2", "mysql")).toEqual(["SELECT `a;b` # c;", "SELECT 2"]);
  // 빈칸 없는 --는 주석이 아니다(1 - -1).
  expect(texts("SELECT 1--1; SELECT 2", "mysql")).toEqual(["SELECT 1--1", "SELECT 2"]);
  expect(dangerOf("/*!50000 DROP TABLE t */", "mysql")).toBe("drop");
  expect(dangerOf("/* DROP TABLE t */ SELECT 1", "mysql")).toBeNull();
});

test("PostgreSQL: 역슬래시는 E 문자열에서만, 달러 인용, 겹친 주석, 매개변수", () => {
  expect(texts("SELECT 'a\\'; SELECT 2", "postgres")).toEqual(["SELECT 'a\\'", "SELECT 2"]);
  expect(texts("SELECT E'a\\';b'; SELECT 2", "postgres")).toEqual(["SELECT E'a\\';b'", "SELECT 2"]);
  expect(texts("DO $$ BEGIN; END; $$; SELECT 2", "postgres")).toEqual(["DO $$ BEGIN; END; $$", "SELECT 2"]);
  expect(texts("SELECT $a$ ; $$ ; $a$; SELECT 2", "postgres")).toEqual(["SELECT $a$ ; $$ ; $a$", "SELECT 2"]);
  expect(texts("SELECT /* a /* ; */ ; */ 1; SELECT 2", "postgres")).toEqual(["SELECT /* a /* ; */ ; */ 1", "SELECT 2"]);
  expect(texts("SELECT $1; SELECT a$b$c; SELECT 3", "postgres")).toEqual(["SELECT $1", "SELECT a$b$c", "SELECT 3"]);
});

test("프로시저·트리거의 BEGIN … END 안에서는 자르지 않고, 트랜잭션 BEGIN은 자른다", () => {
  const proc = "CREATE PROCEDURE p() BEGIN IF 1 THEN SELECT 1; END IF; CASE 1 WHEN 1 THEN SELECT 2; END CASE; SELECT CASE WHEN 1 THEN 2 END; END";
  expect(texts(`${proc}; SELECT 2`, "mysql")).toEqual([proc, "SELECT 2"]);
  for (const k of both) expect(texts("BEGIN; INSERT INTO t VALUES (1); COMMIT;", k)).toEqual(["BEGIN", "INSERT INTO t VALUES (1)", "COMMIT"]);
});

test("커서가 있는 문장 하나를 고른다", () => {
  const sql = "SELECT 1; SELECT 2;\n\n-- 셋째\nSELECT 3;\n";
  const at = (needle: string, off = 0) => statementAt(sql, sql.indexOf(needle) + off, "postgres")?.text;
  expect(statementAt(sql, 0, "postgres")?.text).toBe("SELECT 1");
  expect(at("1;", 2)).toBe("SELECT 1");
  expect(at("2;")).toBe("SELECT 2");
  // 문장 뒤 같은 줄은 앞 문장, 빈 줄은 다음 문장, 맨 끝은 마지막 문장.
  expect(statementAt("SELECT 1;  \nSELECT 2", 11, "mysql")?.text).toBe("SELECT 1");
  expect(at("\n\n", 1)).toBe("-- 셋째\nSELECT 3");
  expect(at("셋째")).toBe("-- 셋째\nSELECT 3");
  expect(statementAt(sql, sql.length, "postgres")?.text).toBe("-- 셋째\nSELECT 3");
  expect(statementAt("  \n", 1, "mysql")).toBeUndefined();
  const s = statementAt(sql, sql.indexOf("2"), "postgres")!;
  expect(sql.slice(s.from, s.to)).toBe(s.text);
});

test("위험한 쿼리: WHERE 없는 UPDATE·DELETE, DROP, TRUNCATE", () => {
  const cases: [string, ReturnType<typeof dangerOf>][] = [
    ["update t set a = 1", "update"],
    ["DELETE FROM t", "delete"],
    ["DELETE FROM t -- WHERE id = 1", "delete"],
    ["UPDATE t SET a = 'WHERE'", "update"],
    ["UPDATE t SET a = (SELECT b FROM c WHERE c.id = 1)", "update"],
    ["DELETE FROM t LIMIT 10", "delete"],
    ["WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x WHERE a = 1", "delete"],
    ["WITH x AS (SELECT 1 WHERE true) UPDATE t SET a = 1", "update"],
    ["EXPLAIN ANALYZE DELETE FROM t", "delete"],
    ["EXPLAIN (ANALYZE) DELETE FROM t", "delete"],
    ["  /* x */ drop table t", "drop"],
    ["DROP DATABASE d", "drop"],
    ["ALTER TABLE t DROP COLUMN a", "drop"],
    ["TRUNCATE t", "truncate"],
    ["ALTER TABLE t TRUNCATE PARTITION p0", "truncate"],
    ["UPDATE t SET a = 1 WHERE id = 1", null],
    ["UPDATE t SET a = (SELECT 1) WHERE id = 1", null],
    ["DELETE FROM t WHERE id IN (SELECT id FROM u)", null],
    ["WITH x AS (DELETE FROM t WHERE a = 1 RETURNING *) SELECT * FROM x", null],
    ["EXPLAIN DELETE FROM t", null],
    ["SELECT * FROM t FOR UPDATE", null],
    ["SELECT * FROM (SELECT 1) x FOR UPDATE", null],
    ["INSERT INTO t (a) VALUES (1) ON DUPLICATE KEY UPDATE a = 2", null],
    ["INSERT INTO t (a) VALUES (1) ON CONFLICT (a) DO UPDATE SET a = 2", null],
    ["CREATE TABLE t (a int REFERENCES u(id) ON DELETE CASCADE)", null],
    ["GRANT SELECT (a), UPDATE (b) ON t TO u", null],
    ["ALTER TABLE t ALTER COLUMN a DROP NOT NULL", null],
    ["SELECT TRUNCATE(1.23, 1)", null],
    ["SELECT 'DROP TABLE t'", null],
    ["SELECT 1", null],
    ["", null],
  ];
  for (const k of both) for (const [sql, want] of cases) expect([k, sql, dangerOf(sql, k)]).toEqual([k, sql, want]);
});

test("읽다 말고 멈춰도 되는 문장만 읽기로 본다", () => {
  for (const k of both) {
    for (const s of ["SELECT 1", "(SELECT 1) UNION (SELECT 2)", "SHOW TABLES", "WITH x AS (SELECT 1) SELECT * FROM x", "EXPLAIN SELECT 1", "SELECT * FROM t FOR UPDATE"]) expect([s, isRead(s, k)]).toEqual([s, true]);
    for (const s of ["INSERT INTO t VALUES (1) RETURNING a", "WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x", "EXPLAIN ANALYZE UPDATE t SET a = 1", "CALL p()", "BEGIN", ""]) expect([s, isRead(s, k)]).toEqual([s, false]);
  }
});

test("읽기 전용을 푸는 문장을 찾는다", () => {
  const yes: [string, DbKind][] = [
    ["START TRANSACTION READ WRITE", "mysql"],
    ["START TRANSACTION READ /* x */ WRITE", "mysql"],
    ["/*!50000 START TRANSACTION READ WRITE */", "mysql"],
    ["SET SESSION TRANSACTION READ WRITE", "mysql"],
    ["SET @@session.transaction_read_only = 0", "mysql"],
    ["SET tx_read_only = 0", "mysql"],
    ["BEGIN ISOLATION LEVEL SERIALIZABLE READ WRITE", "postgres"],
    ["SET default_transaction_read_only = off", "postgres"],
    ["SET \"transaction_read_only\" = off", "postgres"],
    ["DO $$ BEGIN PERFORM set_config('default_transaction_read_only', 'off', false); COMMIT; END $$", "postgres"],
  ];
  for (const [sql, k] of yes) expect([sql, unlocksReadOnly(sql, k)]).toEqual([sql, true]);
  for (const k of both) for (const sql of ["SELECT 1", "SHOW transaction_read_only", "SELECT 'READ WRITE'", "START TRANSACTION", "BEGIN READ ONLY"]) expect([sql, unlocksReadOnly(sql, k)]).toEqual([sql, false]);
});
