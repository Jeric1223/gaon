// MySQL·MariaDB. 행을 받다가 멈추려고(pause) mysql2의 이벤트 방식을 쓴다.
import mysql, { type Connection, type ConnectionOptions, type FieldPacket } from "mysql2";
import type { DbCell, DbConfig } from "../../shared/protocol";
import { binaryCell, CONNECT_TIMEOUT_MS, type DbSession, deferred, type Executed, isLoopback, type OpenDb, orLost, type Page, textCell, tlsOptions } from "./driver";

/** 멈춰 둔 결과를 서버가 끊지 않을 시간(초). 기본 60초는 짧다. 세션 쪽이 이보다 먼저 버린다(HOLD_MS). */
const NET_WRITE_TIMEOUT_S = 600;
const BINARY_CHARSET = 63;
const T = mysql.Types;
const BIT = 16;
const GEOMETRY = 255;
const VECTOR = 242;
const BYTES = new Set<number>([T.VARCHAR, T.VAR_STRING, T.STRING, T.TINY_BLOB, T.MEDIUM_BLOB, T.LONG_BLOB, T.BLOB]);

type Field = FieldPacket & { columnType?: number; characterSet?: number };

/** 텍스트 프로토콜이 준 글자 그대로. 숫자·날짜를 JS 값으로 바꾸지 않아 자릿수와 시간대가 변하지 않는다. */
function cell(v: Buffer | null, f: Field | undefined): DbCell {
  if (v === null) return null;
  const type = f?.columnType ?? 0;
  const binary = type === BIT || type === GEOMETRY || type === VECTOR || (BYTES.has(type) && f?.characterSet === BINARY_CHARSET);
  return binary ? binaryCell(v) : textCell(v.toString("utf8"));
}

/** 도는 문장 하나. */
interface Active {
  rows: DbCell[][];
  fields?: Field[];
  sets: number;
  affected?: number;
  /** 이만큼 모이면 멈추고 깨운다. */
  want: number;
  /** 남은 행을 버리는 중. */
  dropping: boolean;
  done: boolean;
  error?: Error;
  wake?: () => void;
}

async function options(config: DbConfig, password: string): Promise<ConnectionOptions> {
  const ssl = await tlsOptions(config);
  return {
    host: config.host,
    port: config.port,
    user: config.user,
    password,
    ...(config.database ? { database: config.database } : {}),
    connectTimeout: CONNECT_TIMEOUT_MS,
    ...(ssl ? { ssl: { ...ssl, verifyIdentity: ssl.rejectUnauthorized } } : {}),
    // TLS 없이 서버의 공개키를 받으면 길목에서 바꿔치기할 수 있다. 이 컴퓨터 안에서만 허용한다.
    allowPublicKeyRetrieval: isLoopback(config.host),
    // 서버가 이 컴퓨터의 파일을 달라고 하지 못하게 한다.
    flags: ["-LOCAL_FILES"],
    typeCast: (f) => f.buffer(),
  };
}

const explain = (e: Error & { code?: string }): Error =>
  e.code === "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED" ? new Error(`이 서버의 로그인 방식(caching_sha2_password)은 암호화된 연결이 필요합니다. SSL을 켜 주세요.\n${e.message}`) : e;

async function connect(config: DbConfig, password: string): Promise<Connection> {
  const c = mysql.createConnection(await options(config, password));
  await new Promise<void>((resolve, reject) => {
    // 실패한 뒤에도 소켓 오류가 더 올 수 있다. 듣는 곳이 없으면 서버가 죽는다.
    c.on("error", reject);
    c.connect((e) => (e ? reject(e) : resolve()));
  }).catch((e: Error) => {
    c.destroy();
    throw explain(e);
  });
  return c;
}

const simple = (c: Connection, sql: string): Promise<void> => new Promise((resolve, reject) => c.query(sql, (e) => (e ? reject(e) : resolve())));

class MysqlSession implements DbSession {
  private active?: Active;
  private killing?: Promise<void>;
  private closed = false;
  isLost = false;
  private losing = deferred<Error>();
  readonly lost = this.losing.promise;

  constructor(private c: Connection, private config: DbConfig, private password: string) {
    c.on("error", (e: Error) => this.lose(e));
    c.on("end", () => this.lose());
  }

  private lose(e = new Error("DB 연결이 끊겼습니다")): void {
    if (this.closed || this.isLost) return;
    this.isLost = true;
    this.losing.resolve(e);
    this.c.destroy();
  }

  async execute(sql: string, limit: number, params?: string[]): Promise<Executed> {
    // 앞 문장이 끝난 직후에 보낸 취소가 남아 있으면 먼저 받아 낸다.
    await this.settle();
    // 앞 문장이 스스로 풀었더라도 다시 잠근다.
    if (this.config.readOnly) await orLost(simple(this.c, "SET SESSION TRANSACTION READ ONLY"), this.lost);
    const a: Active = { rows: [], sets: 0, want: limit, dropping: false, done: false };
    this.active = a;
    const q = this.c.query({ sql, rowsAsArray: true, ...(params ? { values: params } : {}) });
    q.on("fields", (fields: Field[] | undefined) => {
      if (fields && ++a.sets === 1) a.fields = fields;
    });
    q.on("result", (row: unknown) => {
      if (!Array.isArray(row)) {
        a.affected = (row as { affectedRows?: number }).affectedRows;
        return;
      }
      if (a.dropping || a.sets > 1) return;
      a.rows.push(row.map((v: Buffer | null, i) => cell(v, a.fields?.[i])));
      // 하나 더 받아야 남은 것이 있는지 안다.
      if (a.rows.length > a.want) {
        this.c.pause();
        a.wake?.();
      }
    });
    q.on("error", (e: Error) => {
      a.error = e;
      a.done = true;
      a.wake?.();
    });
    q.on("end", () => {
      a.done = true;
      a.wake?.();
    });
    const page = await this.page(a, limit);
    return {
      ...page,
      columns: a.fields?.map((f) => f.name) ?? null,
      ...(!a.fields && a.affected !== undefined ? { affected: a.affected } : {}),
      ...(a.sets > 1 ? { hiddenSets: a.sets - 1 } : {}),
    };
  }

  private async page(a: Active, limit: number): Promise<Page> {
    if (!a.done && a.rows.length <= limit) {
      a.want = limit;
      await orLost(new Promise<void>((resolve) => {
        a.wake = resolve;
        this.c.resume();
      }), this.lost);
      a.wake = undefined;
    }
    if (a.done) await this.settle();
    if (a.error) throw a.error;
    const rows = limit === Infinity ? a.rows.splice(0) : a.rows.splice(0, limit);
    return { rows, more: a.rows.length > 0 };
  }

  async fetch(limit: number): Promise<Page> {
    if (!this.active) return { rows: [], more: false };
    return this.page(this.active, limit);
  }

  /** 문장이 끝났다. 보낸 KILL이 늦게 닿아 다음 문장을 죽이지 않게 빈 문장으로 받아 낸다. */
  private async settle(): Promise<void> {
    if (!this.killing) return;
    await this.killing.catch(() => {});
    this.killing = undefined;
    await orLost(simple(this.c, "DO 0").catch(() => {}), this.lost);
  }

  async discard(): Promise<void> {
    const a = this.active;
    this.active = undefined;
    if (!a || a.done || this.isLost) return;
    a.dropping = true;
    a.rows = [];
    const ended = new Promise<void>((resolve) => (a.wake = resolve));
    // 중단하지 못하면 남은 행을 모두 받아 버리는 수밖에 없으므로 연결을 버린다.
    await this.cancel().catch((e: Error) => this.lose(e));
    if (!this.isLost) this.c.resume();
    if (!a.done) await orLost(ended, this.lost);
    await this.settle();
  }

  cancel(): Promise<void> {
    this.killing ??= (async () => {
      const k = await connect(this.config, this.password);
      try {
        await simple(k, `KILL QUERY ${Number(this.c.threadId)}`);
      } finally {
        k.destroy();
      }
    })();
    return this.killing;
  }

  close(): void {
    this.closed = true;
    this.c.destroy();
  }
}

export const openMysql: OpenDb = async (config, password) => {
  const c = await connect(config, password);
  try {
    await simple(c, `SET SESSION net_write_timeout = ${NET_WRITE_TIMEOUT_S}`);
    if (config.readOnly) await simple(c, "SET SESSION TRANSACTION READ ONLY");
  } catch (e) {
    c.destroy();
    throw e;
  }
  return new MysqlSession(c, config, password);
};
