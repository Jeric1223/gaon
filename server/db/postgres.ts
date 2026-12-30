// PostgreSQL. 확장 프로토콜의 포털(pg-cursor)로 행을 나눠 받는다. SQL에 DECLARE CURSOR나 LIMIT을 덧붙이지 않는다.
import pg from "pg";
import Cursor from "pg-cursor";
import type { DbCell, DbConfig } from "../../shared/protocol";
import { CONNECT_TIMEOUT_MS, type DbSession, deferred, type Executed, type OpenDb, orLost, type Page, textCell, tlsOptions } from "./driver";

/** DB가 준 글자 그대로. 숫자·날짜를 JS 값으로 바꾸지 않아 자릿수와 시간대가 변하지 않는다. */
const RAW = { getTypeParser: () => (v: string) => v } as unknown as pg.CustomTypesConfig;

/** pg-cursor에는 COPY 처리가 없어 그대로 두면 소켓 처리 중에 예외가 나 서버가 죽는다. */
class SafeCursor extends Cursor<(string | null)[]> {
  copied = false;
  handleCopyInResponse(con: { sendCopyFail(why: string): void }): void {
    con.sendCopyFail("가온에서는 COPY FROM STDIN을 쓸 수 없습니다");
  }
  handleCopyData(): void {
    this.copied = true;
  }
}

/** 서버가 준 문구에 자세한 설명과 힌트를 붙인다. */
function explain(e: Error & { detail?: string; hint?: string; code?: string }): Error {
  const more = [e.detail && `DETAIL: ${e.detail}`, e.hint && `HINT: ${e.hint}`].filter(Boolean);
  if (more.length) e.message = [e.message, ...more].join("\n");
  return e;
}

async function connect(config: DbConfig, password: string): Promise<pg.Client> {
  const c = new pg.Client({
    host: config.host,
    port: config.port,
    user: config.user,
    // 함수로 줘야 PGPASSWORD나 ~/.pgpass의 다른 비밀번호를 대신 쓰지 않는다.
    password: () => password,
    database: config.database,
    // 빼면 PGSSLMODE를 읽는다.
    ssl: (await tlsOptions(config)) ?? false,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    keepAlive: true,
    application_name: "Gaon",
  });
  // 듣는 곳이 없으면 소켓 오류가 서버를 죽인다.
  c.on("error", () => {});
  try {
    await c.connect();
  } catch (e) {
    void c.end().catch(() => {});
    throw explain(e as Error);
  }
  return c;
}

class PostgresSession implements DbSession {
  private cursor?: SafeCursor;
  /** 남은 것이 있는지 보려고 하나 더 받아 둔 행. */
  private extra: DbCell[][] = [];
  private killing?: Promise<void>;
  private closed = false;
  isLost = false;
  private losing = deferred<Error>();
  readonly lost = this.losing.promise;

  constructor(private c: pg.Client, private pid: number, private config: DbConfig, private password: string) {
    const gone = (e?: Error) => {
      if (this.closed || this.isLost) return;
      this.isLost = true;
      this.losing.resolve(e ?? new Error("DB 연결이 끊겼습니다"));
    };
    c.on("error", gone);
    c.on("end", () => gone());
  }

  /** 앞 문장이 스스로 풀었더라도 다시 잠근다. */
  private async lock(): Promise<void> {
    await this.c.query("SET default_transaction_read_only = on").catch((e: { code?: string }) => {
      // 실패한 트랜잭션 안에서는 ROLLBACK 전까지 어떤 문장도 되지 않는다. 사용자의 문장도 같은 답을 받는다.
      if (e.code !== "25P02") throw e;
    });
  }

  async execute(sql: string, limit: number, params: string[] = []): Promise<Executed> {
    // 앞 문장이 끝난 직후에 보낸 취소가 남아 있으면 먼저 기다린다.
    await this.settle();
    if (this.config.readOnly) await orLost(this.lock(), this.lost);
    const cursor = this.c.query(new SafeCursor(sql, params, { rowMode: "array", types: RAW }));
    this.cursor = cursor;
    this.extra = [];
    const { rows, result } = await this.read(cursor, limit);
    const columns = result.fields.length ? result.fields.map((f) => f.name) : null;
    if (cursor.copied) throw new Error("가온에서는 COPY TO STDOUT의 결과를 보여 줄 수 없습니다. 같은 SELECT를 실행해 주세요");
    return { ...this.split(rows, limit), columns, ...(!columns && typeof result.rowCount === "number" ? { affected: result.rowCount } : {}) };
  }

  private async read(cursor: SafeCursor, limit: number): Promise<{ rows: DbCell[][]; result: pg.QueryResult }> {
    try {
      return await orLost(
        new Promise((resolve, reject) => {
          // 0은 끝까지라는 뜻이다.
          const n = limit === Infinity ? 0 : limit + 1 - this.extra.length;
          cursor.read(n, (e, rows, result) => (e ? reject(explain(e)) : resolve({ rows: rows.map((r) => r.map((v) => (v === null ? null : textCell(v)))), result })));
        }),
        this.lost,
      );
    } catch (e) {
      this.cursor = undefined;
      throw e;
    } finally {
      await this.settle();
    }
  }

  private split(rows: DbCell[][], limit: number): Page {
    const all = [...this.extra, ...rows];
    if (all.length <= limit) {
      this.cursor = undefined;
      this.extra = [];
      return { rows: all, more: false };
    }
    this.extra = all.splice(limit);
    return { rows: all, more: true };
  }

  async fetch(limit: number): Promise<Page> {
    if (!this.cursor) return { rows: [], more: false };
    const { rows } = await this.read(this.cursor, limit);
    return this.split(rows, limit);
  }

  /** 보낸 취소가 늦게 닿아 다음 문장을 죽이지 않게 기다린다. */
  private async settle(): Promise<void> {
    if (!this.killing) return;
    await this.killing.catch(() => {});
    this.killing = undefined;
  }

  async discard(): Promise<void> {
    const cursor = this.cursor;
    this.cursor = undefined;
    this.extra = [];
    if (cursor && !this.isLost) await orLost(cursor.close(), this.lost);
  }

  cancel(): Promise<void> {
    this.killing ??= (async () => {
      const k = await connect(this.config, this.password);
      try {
        const r = await k.query<{ ok: boolean }>("SELECT pg_cancel_backend($1) AS ok", [this.pid]);
        if (!r.rows[0]?.ok) throw new Error("DB가 취소를 받아들이지 않았습니다");
      } finally {
        void k.end().catch(() => {});
      }
    })();
    return this.killing;
  }

  close(): void {
    this.closed = true;
    void this.c.end().catch(() => {});
  }
}

export const openPostgres: OpenDb = async (config, password) => {
  const c = await connect(config, password);
  try {
    // 연결 때 받은 번호는 중간 프록시(pgbouncer)가 지어낸 것일 수 있어 직접 묻는다.
    const r = await c.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    if (config.readOnly) await c.query("SET default_transaction_read_only = on");
    return new PostgresSession(c, r.rows[0]!.pid, config, password);
  } catch (e) {
    void c.end().catch(() => {});
    throw e;
  }
};
