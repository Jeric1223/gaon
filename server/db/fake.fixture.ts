// 가짜 DB. 단위 테스트와 화면 점검(scripts/smoke/server.ts)이 쓴다. SQL을 해석하지 않고 정해 둔 말만 알아듣는다.
import type { DbCell, DbConfig } from "../../shared/protocol";
import { type DbSession, deferred, type Executed, type OpenDb, type Page } from "./driver";

export interface FakeDb {
  open: OpenDb;
  /** 열린 순서대로. */
  sessions: FakeSession[];
  /** 다음 open이 던질 오류. */
  refuse?: string;
}

export class FakeSession implements DbSession {
  ran: string[] = [];
  log: string[] = [];
  closed = false;
  isLost = false;
  private losing = deferred<Error>();
  readonly lost = this.losing.promise;
  private rest: DbCell[][] = [];
  private stop?: (e: Error) => void;

  constructor(readonly config: DbConfig, readonly password: string) {}

  cut(): void {
    this.isLost = true;
    this.losing.resolve(new Error("Connection lost"));
    this.stop?.(new Error("Connection lost"));
  }

  /** "rows N"이 있으면 N행, "slow"가 있으면 취소할 때까지 돈다, "bad"면 오류, 쓰기면 1행이 바뀐다. */
  async execute(sql: string, limit: number, params: string[] = []): Promise<Executed> {
    this.ran.push(sql);
    // 스키마 여러 개를 한 번에 읽는 쿼리(schema.ts).
    if (sql.startsWith("/* gaon:tables */")) return { columns: ["s", "n", "v"], more: false, rows: [["app", "people", ""], ["app", "people_v", "1"]] };
    if (sql.startsWith("/* gaon:columns */")) return { columns: ["s", "t", "n", "y", "p"], more: false, rows: [["app", "people", "id", "int", "1"], ["app", "people", "name", "varchar(20)", ""], ["app", "people_v", "id", "int", ""]] };
    if (/information_schema|pg_catalog/.test(sql)) return { columns: ["a", "b", "c", "d"], more: false, rows: params.length === 2 ? [["id", "int", "", "1"], ["name", "varchar(20)", "1", ""]] : params.length ? [["people", "", null, null], ["people_v", "1", null, null]] : [["app", null, null, null]] };
    if (/slow/.test(sql)) await new Promise<void>((_, reject) => (this.stop = reject));
    if (/bad/.test(sql)) throw new Error("You have an error in your SQL syntax near 'bad'");
    if (/version\(\)/.test(sql)) return { columns: ["v"], rows: [["8.0-fake"]], more: false };
    const n = /rows (\d+)/.exec(sql);
    if (!n && !/^\s*(select|show|with)/i.test(sql)) return { columns: null, rows: [], more: false, affected: 1 };
    this.rest = n ? Array.from({ length: Number(n[1]) }, (_, i) => [String(i + 1), `이름 ${i + 1}`]) : [["1", null], ["2", ""]];
    return { columns: ["id", "name"], ...(await this.fetch(limit)) };
  }
  async fetch(limit: number): Promise<Page> {
    const rows = this.rest.splice(0, limit);
    return { rows, more: this.rest.length > 0 };
  }
  async discard(): Promise<void> {
    if (this.rest.length) this.log.push("discard");
    this.rest = [];
  }
  async cancel(): Promise<void> {
    this.log.push("cancel");
    this.stop?.(new Error("Query execution was interrupted"));
  }
  close(): void {
    this.closed = true;
  }
}

export function fakeDb(): FakeDb {
  const db: FakeDb = {
    sessions: [],
    open: async (config, password) => {
      if (db.refuse) throw new Error(db.refuse);
      const s = new FakeSession(config, password);
      db.sessions.push(s);
      return s;
    },
  };
  return db;
}
