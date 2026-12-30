// 채팅의 AI가 하는 조회. 조회마다 세션을 새로 열고 닫아 사용자의 DB 탭과 상태를 나누지 않는다. 접속 설정과 상관없이 읽기 전용이다.
import type { DbCell, DbConfig } from "../../shared/protocol";
import { openDb } from "./catalog";
import type { DbSession, Executed, OpenDb } from "./driver";
import { readSchema, type Schema } from "./schema";

export interface ReadLimits {
  rows: number;
  cell: number;
  total: number;
  ms: number;
}
export const READ_LIMITS: ReadLimits = { rows: 100, cell: 1000, total: 50_000, ms: 30_000 };
const CANCEL_WAIT_MS = 3000;

export interface ReadResult {
  /** 첫 줄은 칸 이름, 다음부터 행 하나씩. 모두 JSON 배열이라 NULL과 글자를 구분한다. */
  text: string;
  rows: number;
  ms: number;
  /** 자른 것들. AI에게 알린다. */
  cut: string[];
}

const STOPPED = "응답을 멈춰 조회를 취소했습니다";

export class DbReader {
  private live = new Set<AbortController>();

  constructor(private open: OpenDb = openDb, private limits: ReadLimits = READ_LIMITS) {}

  /** 도는 조회를 모두 취소한다. */
  stopAll(): void {
    for (const c of this.live) c.abort(new Error(STOPPED));
  }

  /** params는 쓰지 않는다. signal은 도구의 중단 신호. */
  async query(config: DbConfig, password: string, sql: string, signal?: AbortSignal): Promise<ReadResult> {
    const { rows: maxRows, ms: maxMs } = this.limits;
    const stop = new AbortController();
    const onAbort = () => stop.abort(new Error(STOPPED));
    if (signal?.aborted) onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => stop.abort(new Error(`${maxMs / 1000}초가 지나 조회를 취소했습니다`)), maxMs);
    this.live.add(stop);
    const stopped = new Promise<never>((_, reject) => {
      const fail = () => reject(stop.signal.reason as Error);
      if (stop.signal.aborted) fail();
      else stop.signal.addEventListener("abort", fail, { once: true });
    });
    stopped.catch(() => {});
    let session: DbSession | undefined;
    const started = Date.now();
    const cancel = (s: DbSession) => Promise.race([s.cancel().catch(() => {}), new Promise((r) => setTimeout(r, CANCEL_WAIT_MS))]);
    try {
      const opening = this.open({ ...config, readOnly: true }, password);
      // 여는 중에 멈췄으면 열리자마자 닫는다.
      opening.then((s) => stop.signal.aborted && !session && s.close(), () => {});
      session = await Promise.race([opening, stopped]);
      if (stop.signal.aborted) throw stop.signal.reason;
      let got: Executed;
      try {
        got = await Promise.race([session.execute(sql, maxRows), stopped]);
      } catch (e) {
        if (stop.signal.aborted) {
          await cancel(session);
          throw stop.signal.reason;
        }
        throw e;
      }
      // 남은 행을 DB가 계속 만들지 않게 한다.
      if (got.more) await cancel(session);
      return { ...this.render(got), ms: Date.now() - started };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      this.live.delete(stop);
      session?.close();
    }
  }

  /** 테이블 구조를 읽는다(describe 도구와 `#`). stopAll·중단 신호·시간 초과에서 쿼리를 취소하고 그만둔다. */
  async schema(config: DbConfig, password: string, text: string, ms: number = this.limits.ms, signal?: AbortSignal): Promise<Schema> {
    const stop = new AbortController();
    const onAbort = () => stop.abort(new Error(STOPPED));
    const timer = setTimeout(() => stop.abort(new Error(`${ms / 1000}초가 지나 읽기를 멈췄습니다`)), ms);
    this.live.add(stop);
    let session: DbSession | undefined;
    const stopped = new Promise<never>((_, reject) => stop.signal.addEventListener("abort", () => reject(stop.signal.reason as Error), { once: true }));
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    const reading = readSchema(config, password, { text }, async (c, p) => {
      session = await this.open(c, p);
      if (stop.signal.aborted) {
        session.close();
        throw stop.signal.reason;
      }
      return session;
    });
    reading.catch(() => {});
    try {
      return await Promise.race([reading, stopped]);
    } catch (e) {
      if (stop.signal.aborted && session) {
        await Promise.race([session.cancel().catch(() => {}), new Promise((r) => setTimeout(r, CANCEL_WAIT_MS))]);
        session.close();
      }
      throw e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      this.live.delete(stop);
    }
  }

  private render(got: Executed): Omit<ReadResult, "ms"> {
    const { rows: maxRows, cell: maxCell, total } = this.limits;
    const cut: string[] = [];
    let long = false;
    const short = (c: DbCell) => (c !== null && c.length > maxCell ? ((long = true), `${c.slice(0, maxCell)}…`) : c);
    const lines = [JSON.stringify(got.columns ?? [])];
    let used = lines[0]!.length;
    let rows = 0;
    for (const row of got.rows.slice(0, maxRows)) {
      const line = JSON.stringify(row.map(short));
      if (used + line.length + 1 > total) {
        cut.push(`전체 ${total}자를 넘어 ${rows}행까지만 실었습니다`);
        break;
      }
      lines.push(line);
      used += line.length + 1;
      rows++;
    }
    if (got.more || got.rows.length > maxRows) cut.push(`처음 ${maxRows}행까지만 받았습니다`);
    if (long) cut.push(`${maxCell}자를 넘는 칸은 잘랐습니다`);
    return { text: lines.join("\n").slice(0, total), rows, cut };
  }
}
