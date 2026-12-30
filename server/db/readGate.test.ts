import { expect, test } from "bun:test";
import type { DbKind } from "../../shared/sql";
import { refuseRead } from "./readGate";

const passes: [DbKind, string][] = [
  ["mysql", "SELECT id, name FROM people WHERE name = 'a;b' ORDER BY id"],
  ["mysql", "select count(*), replace(name, 'a', 'b'), coalesce(x, 0) from t;"],
  ["mysql", "WITH a AS (SELECT 1) SELECT * FROM a"],
  ["mysql", "EXPLAIN SELECT * FROM t"],
  ["mysql", "DESC people"],
  ["mysql", "SHOW TABLES"],
  ["mysql", "SHOW FULL COLUMNS FROM people"],
  ["mysql", "SHOW CREATE TABLE people"],
  ["mysql", "SHOW INDEX FROM people"],
  ["mysql", "SELECT 'INTO OUTFILE', `update` FROM t"],
  ["postgres", "SELECT pg_size_pretty(pg_total_relation_size('people'::regclass))"],
  ["postgres", "SELECT pg_get_viewdef('v'), pg_typeof(1)"],
  ["postgres", 'SELECT "name" FROM "people" WHERE id IN (1, 2)'],
  ["postgres", "SHOW search_path"],
];

const refused: [DbKind, string][] = [
  // 쓰기와 여러 문장
  ["mysql", "DELETE FROM t"],
  ["mysql", "UPDATE t SET a = 1"],
  ["mysql", "INSERT INTO t VALUES (1)"],
  ["mysql", "SELECT 1; SELECT 2"],
  ["mysql", "SELECT 1; DROP TABLE t"],
  ["mysql", ""],
  ["mysql", "SET SESSION TRANSACTION READ WRITE"],
  ["postgres", "SET default_transaction_read_only = off"],
  ["postgres", "BEGIN READ WRITE"],
  ["mysql", "CALL wipe()"],
  // SELECT … INTO
  ["mysql", "SELECT * FROM t INTO OUTFILE '/tmp/x'"],
  ["mysql", "SELECT 1 INTO @a"],
  ["mysql", "SELECT 1 INTO DUMPFILE '/tmp/x'"],
  ["postgres", "SELECT * INTO t2 FROM t"],
  ["postgres", "COPY t TO '/tmp/x'"],
  // 쓰기가 든 WITH·EXPLAIN
  ["postgres", "WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d"],
  ["postgres", "EXPLAIN ANALYZE UPDATE t SET a = 1"],
  ["postgres", "EXPLAIN ANALYZE CREATE TABLE x AS SELECT 1"],
  ["postgres", "EXPLAIN ANALYZE EXECUTE p"],
  ["mysql", "EXPLAIN FOR CONNECTION 3"],
  // 잠금
  ["mysql", "SELECT * FROM t FOR UPDATE"],
  ["mysql", "SELECT * FROM t FOR SHARE"],
  ["mysql", "SELECT * FROM t LOCK IN SHARE MODE"],
  ["postgres", "SELECT * FROM t FOR KEY SHARE"],
  // 읽기 전용 세션으로도 막히지 않는 함수
  ["postgres", "SELECT pg_reload_conf()"],
  ["postgres", "SELECT pg_catalog.pg_terminate_backend(1)"],
  ["postgres", "SELECT pg_read_file('/etc/passwd')"],
  ["postgres", "SELECT pg_advisory_lock(1)"],
  ["postgres", "SELECT set_config('default_transaction_read_only', 'off', false)"],
  ["postgres", "SELECT PG_SLEEP (100)"],
  ["postgres", 'SELECT "pg_read_file"(\'/etc/passwd\')'],
  ["postgres", 'SELECT pg_catalog."pg_reload_conf" /* x */ ()'],
  ["postgres", "SELECT U&\"pg\\005Freload_conf\"()"],
  ["postgres", "SELECT dblink_exec('x', 'DROP TABLE t')"],
  ["postgres", "SELECT lo_export(1, '/tmp/x')"],
  ["postgres", "SELECT query_to_xml('select 1', true, true, '')"],
  ["postgres", "SELECT * FROM ts_stat('select 1')"],
  ["postgres", "SELECT nextval('s')"],
  ["postgres", "SELECT setval('s', 1)"],
  ["postgres", "SELECT inet_server_addr()"],
  ["mysql", "SELECT LOAD_FILE('/etc/passwd')"],
  ["mysql", "SELECT GET_LOCK('a', 10)"],
  ["mysql", "SELECT RELEASE_ALL_LOCKS()"],
  ["mysql", "SELECT SLEEP(100)"],
  ["mysql", "SELECT BENCHMARK(1000000, MD5('a'))"],
  ["mysql", "SELECT sys_exec('ls')"],
  ["mysql", "SELECT `sleep`(100)"],
  // 헷갈리는 것
  ["mysql", "SELECT 1 /*! INTO OUTFILE '/tmp/x' */"],
  ["mysql", "SELECT 1 /*M! INTO OUTFILE '/tmp/x' */"],
  ["mysql", "SELECT 'a\\' INTO OUTFILE '/tmp/x' -- '"],
  ["mysql", "SHOW GRANTS"],
  ["mysql", "SHOW CREATE USER root"],
  ["mysql", "SHOW PROCESSLIST"],
  ["mysql", "SHOW VARIABLES"],
  ["postgres", "SHOW data_directory"],
  ["postgres", "SHOW ALL"],
  ["mysql", "DO SLEEP(1)"],
  // 받은 글을 SQL로 실행하는 확장 함수는 안을 볼 수 없다.
  ["postgres", "SELECT * FROM crosstab('SELECT pg_read_file(''/etc/passwd''), 1, 2') AS t(a text, b text)"],
  ["postgres", "SELECT * FROM crosstab3('SELECT 1')"],
  ["postgres", "SELECT * FROM connectby('t', 'id', 'parent', '1', 0) AS t(a text)"],
  ["postgres", "SELECT * FROM pgr_dijkstra('SELECT 1', 1, 2)"],
];

test.each(passes)("읽기는 통과한다: %s %s", (kind, sql) => {
  expect(refuseRead(sql, kind)).toBeNull();
});

test.each(refused)("거절한다: %s %s", (kind, sql) => {
  expect(refuseRead(sql, kind)).toBeString();
});
