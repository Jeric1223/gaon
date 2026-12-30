// 실제 DB로 드라이버를 확인한다: GAON_DB_TEST=1 bun test ./server/db/driver.docker.test.ts (Docker 필요). 없으면 건너뛴다.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readTree, testDb } from "./catalog";
import { refuseRead } from "./readGate";
import { DbReader, READ_LIMITS } from "./reader";
import { readSchema, renderSchema } from "./schema";
import { DOCKER, PASSWORD, SERVERS, startDb, type TestDb } from "./docker.fixture";
import type { DbSession } from "./driver";

const message = (p: Promise<unknown>) => p.then(() => "통과", (e: Error) => e.message);

for (const server of SERVERS) {
  describe.skipIf(!DOCKER)(server.name, () => {
    const my = server.kind === "mysql";
    let db: TestDb;
    const open: DbSession[] = [];
    const session = async (change?: Parameters<TestDb["open"]>[0]) => {
      const s = await db.open(change);
      open.push(s);
      return s;
    };
    /** DB의 프로세스 목록에서 이 표시가 든 도는 쿼리 수. */
    const running = async (s: DbSession, mark: string) => {
      const sql = my
        ? `SELECT count(*) FROM information_schema.processlist WHERE command = 'Query' AND info LIKE '%${mark}%' AND info NOT LIKE '%processlist%'`
        : `SELECT count(*) FROM pg_stat_activity WHERE state = 'active' AND query LIKE '%${mark}%' AND pid <> pg_backend_pid()`;
      return Number((await s.execute(sql, 1)).rows[0]![0]);
    };
    const until = async (check: () => Promise<boolean>) => {
      for (let i = 0; i < 50; i++) {
        if (await check()) return true;
        await Bun.sleep(100);
      }
      return false;
    };
    /** n행을 만드는 SELECT. */
    const series = (n: number, extra = "") =>
      my ? `WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 1000) SELECT (a.n - 1) * 1000 + b.n AS n${extra} FROM s a JOIN s b WHERE (a.n - 1) * 1000 + b.n <= ${n}` : `SELECT n${extra} FROM generate_series(1, ${n}) n`;

    beforeAll(async () => {
      db = await startDb(server);
    }, 120_000);
    afterAll(async () => {
      for (const s of open) s.close();
      await db?.stop();
    }, 30_000);

    test("연결 테스트: 버전을 주고, 비밀번호·주소가 틀리면 알린다. 오류에 비밀번호가 없다", async () => {
      expect(await testDb(db.config, PASSWORD)).toMatch(/\d+\.\d+/);
      const wrong = await message(testDb(db.config, "CANARY-wrong"));
      expect(wrong).toMatch(/Access denied|password authentication failed/);
      expect(wrong).not.toContain("CANARY");
      expect(await message(testDb({ ...db.config, port: 1 }, PASSWORD))).toContain("ECONNREFUSED");
      expect(await message(testDb({ ...db.config, database: "nope" }, PASSWORD))).toMatch(/nope/);
    });

    test("SSL: 암호화만 하거나, 인증서를 확인해 모르는 인증서를 거부한다", async () => {
      const ssl = await message(testDb({ ...db.config, ssl: "require" }, PASSWORD));
      // postgres 이미지는 TLS를 켜지 않는다. 몰래 평문으로 붙지 않아야 한다.
      if (my) expect(ssl).toBe("통과");
      else expect(ssl).toContain("does not support SSL");
      expect(await message(testDb({ ...db.config, ssl: "verify" }, PASSWORD))).not.toBe("통과");
      expect(await message(testDb({ ...db.config, ssl: "verify", caFile: "/없는/ca.pem" }, PASSWORD))).toContain("CA 파일을 읽지 못했습니다");
    });

    test("읽기와 쓰기, 영향받은 행 수, 같은 세션의 트랜잭션과 임시 테이블", async () => {
      const s = await session();
      expect(await s.execute("CREATE TABLE people (id int PRIMARY KEY, name varchar(20))", 500)).toMatchObject({ columns: null, rows: [], more: false });
      expect((await s.execute("INSERT INTO people VALUES (1, 'a'), (2, 'b'), (3, NULL)", Infinity)).affected).toBe(3);
      expect((await s.execute("UPDATE people SET name = 'z' WHERE id < 3", Infinity)).affected).toBe(2);
      expect(await s.execute("SELECT id, name FROM people ORDER BY id", 500)).toEqual({ columns: ["id", "name"], rows: [["1", "z"], ["2", "z"], ["3", null]], more: false });
      expect(await s.execute("SELECT id FROM people WHERE id > 9", 500)).toEqual({ columns: ["id"], rows: [], more: false });
      await s.execute("BEGIN", Infinity);
      await s.execute("DELETE FROM people", Infinity);
      const other = await session();
      expect((await other.execute("SELECT count(*) FROM people", 1)).rows).toEqual([["3"]]);
      await s.execute("ROLLBACK", Infinity);
      expect((await s.execute("SELECT count(*) FROM people", 1)).rows).toEqual([["3"]]);
      await s.execute("CREATE TEMPORARY TABLE tmp (a int)", Infinity);
      expect((await s.execute("SELECT * FROM tmp", 1)).columns).toEqual(["a"]);
    });

    test("DB 오류는 원문 그대로 주고 세션은 계속 쓴다", async () => {
      const s = await session();
      expect(await message(s.execute("SELECT * FROM no_such_table", 500))).toMatch(/no_such_table.*(doesn't|does not) exist/);
      expect(await message(s.execute("SELEC 1", 500))).toMatch(/syntax/);
      expect((await s.execute("SELECT 1", 500)).rows).toEqual([["1"]]);
    });

    test("한 번에 문장 하나만 받는다", async () => {
      const s = await session();
      expect(await message(s.execute("SELECT 1; SELECT 2", 500))).not.toBe("통과");
    });

    test("500행에서 멈추고, 이어 받으면 빠지거나 겹치지 않는다", async () => {
      const s = await session();
      const first = await s.execute(series(1200), 500);
      expect([first.rows.length, first.more]).toEqual([500, true]);
      const second = await s.fetch(500);
      expect([second.rows.length, second.more]).toEqual([500, true]);
      const last = await s.fetch(500);
      expect([last.rows.length, last.more]).toEqual([200, false]);
      const all = [...first.rows, ...second.rows, ...last.rows].map(([n]) => Number(n));
      expect(new Set(all).size).toBe(1200);
      expect(Math.max(...all)).toBe(1200);
      // 딱 맞으면 남은 것이 없다.
      expect((await s.execute(series(500), 500)).more).toBe(false);
      expect((await s.execute(series(501), 500)).more).toBe(true);
      await s.discard();
      expect((await s.execute(series(1200), Infinity)).rows).toHaveLength(1200);
    });

    test("큰 결과도 앞부분만 받고 메모리에 올리지 않는다. 버리면 DB에서도 끝난다", async () => {
      const s = await session();
      const watch = await session();
      const before = process.memoryUsage().rss;
      const t = Date.now();
      // 1KB × 100만 행(1GB).
      const big = await s.execute(`${series(1_000_000, my ? ", REPEAT('x', 1000) AS big_mark" : ", repeat('x', 1000) AS big_mark")}`, 500);
      expect([big.rows.length, big.more]).toEqual([500, true]);
      await Bun.sleep(500);
      expect((process.memoryUsage().rss - before) / 1e6).toBeLessThan(200);
      await s.discard();
      expect(await until(async () => (await running(watch, "big_mark")) === 0)).toBe(true);
      expect((await s.execute("SELECT 1", 500)).rows).toEqual([["1"]]);
      expect(Date.now() - t).toBeLessThan(20_000);
    }, 30_000);

    test("취소하면 DB의 프로세스 목록에서 사라지고 세션은 이어 쓴다", async () => {
      const s = await session();
      const watch = await session();
      await s.execute("CREATE TEMPORARY TABLE keep_me (a int)", Infinity);
      const slow = my ? "SELECT count(*) AS cancel_mark FROM information_schema.columns a, information_schema.columns b, information_schema.columns c" : "SELECT pg_sleep(60) AS cancel_mark";
      const result = message(s.execute(slow, 500));
      expect(await until(async () => (await running(watch, "cancel_mark")) === 1)).toBe(true);
      const t = Date.now();
      await s.cancel();
      expect(await result).toMatch(/interrupted|canceling statement/);
      expect(Date.now() - t).toBeLessThan(5000);
      expect(await until(async () => (await running(watch, "cancel_mark")) === 0)).toBe(true);
      // 늦게 닿은 취소가 다음 문장을 죽이지 않고, 임시 테이블도 그대로다.
      for (let i = 0; i < 5; i++) expect((await s.execute("SELECT * FROM keep_me", 500)).columns).toEqual(["a"]);
    }, 30_000);

    test("이미 끝난 문장의 취소가 다음 문장을 죽이지 않는다", async () => {
      const s = await session();
      for (let i = 0; i < 10; i++) {
        const done = s.execute("SELECT 1", 500);
        const cancel = s.cancel().catch(() => {});
        await done.catch(() => {});
        await cancel;
        expect((await s.execute("SELECT 2", 500)).rows).toEqual([["2"]]);
      }
    }, 30_000);

    test("읽기 전용: 쓰기와 DDL을 DB가 거부한다", async () => {
      const w = await session();
      await w.execute("CREATE TABLE locked (a int)", Infinity);
      await w.execute("INSERT INTO locked VALUES (1)", Infinity);
      const s = await session({ readOnly: true });
      expect((await s.execute("SELECT a FROM locked", 500)).rows).toEqual([["1"]]);
      const writes = ["INSERT INTO locked VALUES (2)", "UPDATE locked SET a = 2", "DELETE FROM locked", "CREATE TABLE other (a int)", "DROP TABLE locked", "TRUNCATE TABLE locked", "ALTER TABLE locked ADD b int"];
      for (const sql of writes) expect([sql, await message(s.execute(sql, Infinity))]).toEqual([sql, expect.stringMatching(/read.only transaction/i) as unknown as string]);
      // 트랜잭션을 열어도 같다.
      await s.execute("BEGIN", Infinity);
      expect(await message(s.execute(writes[0]!, Infinity))).toMatch(/read.only transaction/i);
      await s.execute("ROLLBACK", Infinity);
      // 설정을 푸는 문장은 위(sessions)에서 막지만, 새어 나가도 다음 문장 전에 다시 잠근다.
      await s.execute(my ? "SET SESSION TRANSACTION READ WRITE" : "SET default_transaction_read_only = off", Infinity);
      expect(await message(s.execute(writes[0]!, Infinity))).toMatch(/read.only transaction/i);
      expect((await w.execute("SELECT count(*) FROM locked", 1)).rows).toEqual([["1"]]);
    });

    test("값은 DB가 준 글자 그대로다: NULL, 빈 문자열, BIGINT, DECIMAL, 날짜, 한글, 이진", async () => {
      const s = await session();
      const sql = my
        ? "CREATE TABLE vals (n int, e varchar(5), b bigint, u bigint unsigned, d decimal(38,10), dt datetime(6), day date, ts timestamp NULL, ko varchar(10), bin varbinary(4), js json)"
        : "CREATE TABLE vals (n int, e varchar(5), b bigint, u numeric, d decimal(38,10), dt timestamp, day date, ts timestamptz, ko varchar(10), bin bytea, js json)";
      await s.execute(sql, Infinity);
      const bin = my ? "x'00ff'" : "'\\x00ff'";
      await s.execute(`INSERT INTO vals VALUES (NULL, '', 9223372036854775807, 18446744073709551615, 1234567890123456789012345678.0123456789, '2024-02-29 23:59:59.123456', '2024-02-29', '2024-01-01 00:00:00', '가온😀', ${bin}, '{"a": 1}')`, Infinity);
      const { rows } = await s.execute("SELECT * FROM vals", 500);
      const ts = rows[0]![7];
      expect(ts).toStartWith("2024-01-01 00:00:00");
      expect(rows[0]!.filter((_, i) => i !== 7)).toEqual([null, "", "9223372036854775807", "18446744073709551615", "1234567890123456789012345678.0123456789", "2024-02-29 23:59:59.123456", "2024-02-29", "가온😀", my ? "0x00ff" : "\\x00ff", '{"a": 1}']);
    });

    test("스키마, 테이블·뷰, 컬럼 목록", async () => {
      const s = await session();
      await s.execute("CREATE TABLE tree_t (id int PRIMARY KEY, memo varchar(30))", Infinity);
      await s.execute("CREATE VIEW tree_v AS SELECT id FROM tree_t", Infinity);
      const schema = my ? "app" : "public";
      const schemas = (await readTree(db.config, PASSWORD, {})).map((i) => i.name);
      expect(schemas).toContain(schema);
      expect(schemas.filter((n) => /^(information_schema|mysql|sys|pg_.*)$/.test(n))).toEqual([]);
      const tables = await readTree(db.config, PASSWORD, { schema });
      expect(tables).toContainEqual({ name: "tree_t" });
      expect(tables).toContainEqual({ name: "tree_v", view: true });
      expect(await readTree(db.config, PASSWORD, { schema, table: "tree_t" })).toEqual([
        { name: "id", type: expect.stringMatching(/^int/) as unknown as string, pk: true },
        { name: "memo", type: my ? "varchar(30)" : "character varying(30)", nullable: true },
      ]);
      // 이름은 값으로 넘긴다.
      expect(await readTree(db.config, PASSWORD, { schema: "x' OR '1'='1" })).toEqual([]);
    });

    test("AI에게 줄 구조를 한 접속에서 읽는다: 기본 스키마와 글에 나온 스키마, 복합 기본 키", async () => {
      const s = await session();
      const base = my ? "app" : "public";
      await s.execute("CREATE TABLE ai_pk (a int, b int, note varchar(10), PRIMARY KEY (a, b))", Infinity);
      await s.execute(my ? "CREATE DATABASE ai_extra" : "CREATE SCHEMA ai_extra", Infinity);
      await s.execute("CREATE TABLE ai_extra.ai_other (id int PRIMARY KEY)", Infinity);
      const only = await readSchema(db.config, PASSWORD, { text: "ai_pk를 읽어 줘" });
      expect(only.tables.map((t) => t.schema)).not.toContain("ai_extra");
      expect(only.tables.find((t) => t.name === "ai_pk")!.columns).toMatchObject([{ name: "a", pk: true }, { name: "b", pk: true }, { name: "note" }]);
      expect([...only.mentioned]).toEqual([`${base}.ai_pk`]);
      const both = await readSchema(db.config, PASSWORD, { text: "ai_extra의 ai_other" });
      expect(renderSchema(both).text).toContain("ai_extra.ai_other (id int");
      expect(renderSchema(both).text).toContain(`${base}.ai_pk (a int`);
    });

    test("AI 조회: 허용하는 읽기는 실제로 돌고, 세션은 쓰기를 막으며, 멈추거나 시간이 넘으면 DB에 도는 쿼리가 남지 않는다", async () => {
      const admin = await session();
      await admin.execute("CREATE TABLE ai_read (a int PRIMARY KEY)", Infinity);
      await admin.execute("INSERT INTO ai_read VALUES (1), (2)", Infinity);
      const reader = new DbReader();
      const reads = my
        ? ["SELECT * FROM ai_read", "SHOW TABLES", "SHOW FULL COLUMNS FROM ai_read", "SHOW INDEX FROM ai_read", "SHOW CREATE TABLE ai_read", "DESC ai_read", "EXPLAIN SELECT * FROM ai_read"]
        : ["SELECT * FROM ai_read", "SHOW search_path", "SHOW server_version", "EXPLAIN SELECT * FROM ai_read", "SELECT pg_size_pretty(pg_total_relation_size('ai_read'))"];
      for (const sql of reads) {
        expect(refuseRead(sql, server.kind)).toBeNull();
        expect((await reader.query(db.config, PASSWORD, sql)).rows).toBeGreaterThan(0);
      }
      // 검사를 지나쳤다고 쳐도 읽기 전용 세션이 막는다. 접속 설정은 읽기 전용이 아니다.
      expect(db.config.readOnly).toBe(false);
      await expect(reader.query(db.config, PASSWORD, "DELETE FROM ai_read")).rejects.toThrow(/read.only/i);
      const slow = my ? "SELECT SLEEP(30) AS ai_mark" : "SELECT pg_sleep(30) AS ai_mark";
      const abort = new AbortController();
      for (const [limits, stop] of [[READ_LIMITS, () => abort.abort()], [{ ...READ_LIMITS, ms: 1500 }, () => {}]] as const) {
        const got = message(new DbReader(undefined, limits).query(db.config, PASSWORD, slow, abort.signal.aborted ? undefined : abort.signal));
        expect(await until(async () => (await running(admin, "ai_mark")) === 1)).toBe(true);
        stop();
        expect(await got).toContain("취소했습니다");
        expect(await until(async () => (await running(admin, "ai_mark")) === 0)).toBe(true);
      }
    });

    test("DB가 연결을 끊으면 알린다: 쉬는 중에도, 도는 중에도", async () => {
      const admin = await session();
      const kill = async (s: DbSession) => {
        const id = Number((await s.execute(my ? "SELECT connection_id()" : "SELECT pg_backend_pid()", 1)).rows[0]![0]);
        return () => admin.execute(my ? `KILL ${id}` : `SELECT pg_terminate_backend(${id})`, Infinity);
      };
      const idle = await session();
      await (await kill(idle))();
      expect((await Promise.race([idle.lost, Bun.sleep(5000)])) instanceof Error).toBe(true);
      expect(idle.isLost).toBe(true);
      const busy = await session();
      const cut = await kill(busy);
      const result = message(busy.execute(my ? "SELECT SLEEP(30)" : "SELECT pg_sleep(30)", 500));
      await Bun.sleep(300);
      await cut();
      expect(await Promise.race([result, Bun.sleep(5000).then(() => "시간 초과")])).not.toMatch(/통과|시간 초과/);
      expect(await until(async () => busy.isLost)).toBe(true);
    }, 20_000);

    if (my) {
      test("프로시저가 결과 표를 여러 개 주면 첫 표를 주고 나머지 수를 알린다", async () => {
        const s = await session();
        await s.execute("CREATE PROCEDURE two() BEGIN SELECT 1 AS a; SELECT 2 AS b; END", Infinity);
        expect(await s.execute("CALL two()", Infinity)).toEqual({ columns: ["a"], rows: [["1"]], more: false, hiddenSets: 1 });
      });
    } else {
      test("RETURNING은 끝까지 실행되고, COPY STDIN/STDOUT은 서버를 죽이지 않고 거절한다", async () => {
        const s = await session();
        await s.execute("CREATE TABLE ret (a int)", Infinity);
        expect((await s.execute("INSERT INTO ret SELECT generate_series(1, 700) RETURNING a", Infinity)).rows).toHaveLength(700);
        expect(await message(s.execute("COPY ret FROM STDIN", Infinity))).toContain("COPY FROM STDIN을 쓸 수 없습니다");
        expect(await message(s.execute("COPY ret TO STDOUT", Infinity))).toContain("COPY TO STDOUT");
        expect((await s.execute("SELECT count(*) FROM ret", 1)).rows).toEqual([["700"]]);
      });
    }
  });
}
