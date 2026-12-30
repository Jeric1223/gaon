// 화면의 DB 탭마다 DB 세션 하나. 같은 탭의 쿼리는 같은 세션에서 차례로 돈다. 웹소켓은 모르고 보낼 함수만 받는다.
import type { DbCell, DbClientMsg, DbServerMsg } from "../../shared/protocol";
import { dangerOf, isRead, unlocksReadOnly } from "../../shared/sql";
import { openDb, readTree, testDb } from "./catalog";
import type { DbSession, OpenDb } from "./driver";
import { type DbConnectionStore, parseConfig, parsePassword } from "./store";

export const FIRST_ROWS = 500;
const MAX_FETCH = 5000;
const MAX_SQL = 1_000_000;
const MAX_TABS = 50;
/** 멈춰 둔 결과를 들고 있는 시간. 들고 있는 동안 DB는 그 테이블의 구조 변경을 막을 수 있어 짧게 둔다. */
const HOLD_MS = 2 * 60_000;
const CLOSE_WAIT_MS = 3000;

interface Tab {
  connId: string;
  session?: DbSession;
  /** 세션을 연 설정. 바뀌면 다시 접속한다. */
  key?: string;
  /** 도는 일. 끝나기 전에는 다른 일을 받지 않는다. */
  busy?: { runId: string; cancelled: boolean; done: Promise<void> };
  /** 더 받을 수 있는 결과. rest는 끝까지 실행한 쓰기의 남은 행. */
  held?: { runId: string; rest?: DbCell[][]; timer: ReturnType<typeof setTimeout> };
  closed: boolean;
}

const id = (v: unknown, what: string): string => {
  if (typeof v !== "string" || !v || v.length > 200) throw new Error(`${what}이(가) 올바르지 않습니다`);
  return v;
};
const text = (e: unknown): string => (e instanceof Error && e.message ? e.message : String((e as { code?: unknown })?.code ?? e));

export class DbTabs {
  private tabs = new Map<string, Tab>();

  constructor(private store: DbConnectionStore, private send: (m: DbServerMsg) => void, private open: OpenDb = openDb, private holdMs = HOLD_MS) {}

  /** 메시지 하나를 처리한다. 오래 걸리는 일도 있으니 부르는 쪽은 기다리지 않는다. 던지지 않는다. */
  async handle(msg: DbClientMsg): Promise<void> {
    try {
      switch (msg.type) {
        case "db.list":
          return await this.list();
        case "db.save":
        case "db.test":
          return await this.form(msg);
        case "db.delete": {
          const connId = id(msg.id, "접속");
          await this.store.remove(connId);
          for (const [tabId, t] of this.tabs) if (t.connId === connId) void this.close(tabId);
          return await this.list();
        }
        case "db.tree":
          return await this.tree(msg);
        case "db.run":
          return await this.run(msg);
        case "db.more":
          return await this.more(msg);
        case "db.cancel":
          return await this.cancel(id(msg.tabId, "탭"), id(msg.runId, "실행"));
        case "db.close":
          return await this.close(id(msg.tabId, "탭"));
      }
    } catch (e) {
      this.send({ type: "error", message: text(e) });
    }
  }

  private async list(): Promise<void> {
    this.send({ type: "db.list", ...(await this.store.list()) });
  }

  private async form(msg: Extract<DbClientMsg, { type: "db.save" | "db.test" }>): Promise<void> {
    const requestId = id(msg.requestId, "요청");
    try {
      const connId = msg.id === undefined ? undefined : id(msg.id, "접속");
      if (msg.type === "db.save") {
        const saved = await this.store.save(msg.config, msg.password, connId);
        this.send({ type: "db.form", requestId, saved });
        return await this.list();
      }
      const config = parseConfig(msg.config);
      // 비워 두면 저장된 비밀번호로 시험한다.
      const password = parsePassword(msg.password) || (connId ? await this.store.password(connId) : "");
      this.send({ type: "db.form", requestId, version: await testDb(config, password, this.open) });
    } catch (e) {
      this.send({ type: "db.form", requestId, error: text(e) });
    }
  }

  private async tree(msg: Extract<DbClientMsg, { type: "db.tree" }>): Promise<void> {
    const connId = id(msg.connId, "접속");
    const at = { ...(msg.schema === undefined ? {} : { schema: id(msg.schema, "스키마") }), ...(msg.table === undefined ? {} : { table: id(msg.table, "테이블") }) };
    if (at.table !== undefined && at.schema === undefined) throw new Error("스키마가 올바르지 않습니다");
    try {
      const { config, password } = await this.store.get(connId);
      this.send({ type: "db.tree", connId, ...at, items: await readTree(config, password, at, this.open) });
    } catch (e) {
      this.send({ type: "db.tree", connId, ...at, error: text(e) });
    }
  }

  /** 탭의 일을 하나만 돌린다. fn이 던지면 db.error로 알린다. */
  private async work(tabId: string, tab: Tab, runId: string, fn: (busy: NonNullable<Tab["busy"]>) => Promise<void>): Promise<void> {
    if (tab.busy) return this.send({ type: "db.error", tabId, runId, message: "이 탭에서 다른 쿼리가 도는 중입니다" });
    let finish!: () => void;
    const busy = { runId, cancelled: false, done: new Promise<void>((r) => (finish = r)) };
    tab.busy = busy;
    try {
      await fn(busy);
    } catch (e) {
      this.unhold(tab);
      const lost = !!tab.session?.isLost;
      if (lost) this.drop(tab);
      this.send({ type: "db.error", tabId, runId, message: text(e), ...(busy.cancelled ? { cancelled: true } : {}), ...(lost ? { lost: true } : {}) });
    } finally {
      tab.busy = undefined;
      if (tab.closed) this.drop(tab);
      finish();
    }
  }

  private async run(msg: Extract<DbClientMsg, { type: "db.run" }>): Promise<void> {
    const tabId = id(msg.tabId, "탭");
    const runId = id(msg.runId, "실행");
    const connId = id(msg.connId, "접속");
    let tab = this.tabs.get(tabId);
    if (!tab) {
      if (this.tabs.size >= MAX_TABS) throw new Error(`DB 탭은 ${MAX_TABS}개까지 쓸 수 있습니다`);
      this.tabs.set(tabId, (tab = { connId, closed: false }));
    }
    const t = tab;
    await this.work(tabId, t, runId, async (busy) => {
      const sql = msg.sql;
      if (typeof sql !== "string" || !sql.trim()) throw new Error("실행할 SQL이 없습니다");
      if (sql.length > MAX_SQL) throw new Error(`SQL은 ${MAX_SQL}자까지 실행할 수 있습니다`);
      const { config, password } = await this.store.get(connId);
      // 화면이 먼저 묻는다. 묻지 않고 온 것은 여기서 막는다.
      if (msg.confirmed !== true && dangerOf(sql, config.kind)) throw new Error("확인하지 않은 위험한 쿼리라 실행하지 않았습니다");
      if (config.readOnly && unlocksReadOnly(sql, config.kind)) throw new Error("읽기 전용 접속에서는 읽기 전용을 푸는 문장을 실행할 수 없습니다. 접속 설정에서 읽기 전용을 꺼 주세요");
      const { name: _, ...rest } = config;
      const key = JSON.stringify([connId, rest, password]);
      if (t.session && (t.key !== key || t.session.isLost)) {
        if (t.connId === connId && !t.session.isLost) this.send({ type: "db.notice", tabId, message: "접속 설정이 바뀌어 새로 접속했습니다. 끝내지 않은 트랜잭션과 임시 테이블은 사라졌습니다" });
        this.drop(t);
      }
      if (t.held) {
        this.unhold(t);
        // 버리다 끊기면 아래에서 새로 접속한다. 아직 이 문장은 보내지 않았다.
        await t.session?.discard().catch(() => {});
        if (t.session?.isLost) this.drop(t);
      }
      if (!t.session) {
        const session = await this.open(config, password);
        Object.assign(t, { connId, session, key });
        void session.lost.then(() => {
          if (t.session !== session || t.busy) return;
          this.unhold(t);
          this.drop(t);
          this.send({ type: "db.lost", tabId });
        });
      }
      if (busy.cancelled || t.closed) throw new Error("실행하기 전에 취소했습니다");
      const read = isRead(sql, config.kind);
      const start = performance.now();
      // 쓰기는 도중에 멈추면 되돌려지거나 커밋이 늦어진다. 끝까지 돌리고 남은 행만 들고 있는다.
      const r = await t.session!.execute(sql, read ? FIRST_ROWS : Infinity);
      const ms = Math.round(performance.now() - start);
      const rest500 = r.rows.length > FIRST_ROWS ? r.rows.splice(FIRST_ROWS) : undefined;
      const more = r.more || !!rest500;
      if (more) this.hold(tabId, t, runId, rest500);
      this.send({
        type: "db.result", tabId, runId, columns: r.columns, rows: r.rows, more, ms,
        ...(r.affected === undefined ? {} : { affected: r.affected }),
        ...(r.hiddenSets ? { hiddenSets: r.hiddenSets } : {}),
        ...(busy.cancelled ? { cancelMissed: true } : {}),
      });
    });
  }

  private async more(msg: Extract<DbClientMsg, { type: "db.more" }>): Promise<void> {
    const tabId = id(msg.tabId, "탭");
    const runId = id(msg.runId, "실행");
    if (!Number.isInteger(msg.count) || msg.count < 1 || msg.count > MAX_FETCH) throw new Error("받을 행 수가 올바르지 않습니다");
    const t = this.tabs.get(tabId);
    if (!t || (t.held?.runId !== runId && !t.busy)) return this.send({ type: "db.rows", tabId, runId, rows: [], more: false, stopped: true });
    await this.work(tabId, t, runId, async () => {
      const held = t.held;
      if (held?.runId !== runId) return this.send({ type: "db.rows", tabId, runId, rows: [], more: false, stopped: true });
      this.unhold(t);
      const page = held.rest ? { rows: held.rest.splice(0, msg.count), more: held.rest.length > 0 } : await t.session!.fetch(msg.count);
      if (page.more) this.hold(tabId, t, runId, held.rest);
      this.send({ type: "db.rows", tabId, runId, ...page });
    });
  }

  private hold(tabId: string, t: Tab, runId: string, rest?: DbCell[][]): void {
    const timer = setTimeout(() => void this.expire(tabId, t, runId), this.holdMs);
    timer.unref?.();
    t.held = { runId, ...(rest ? { rest } : {}), timer };
  }

  private unhold(t: Tab): void {
    clearTimeout(t.held?.timer);
    t.held = undefined;
  }

  /** 오래 들고 있던 결과를 버린다. */
  private async expire(tabId: string, t: Tab, runId: string): Promise<void> {
    if (t.busy || t.held?.runId !== runId) return;
    await this.work(tabId, t, runId, async () => {
      this.unhold(t);
      await t.session?.discard();
      this.send({ type: "db.rows", tabId, runId, rows: [], more: false, stopped: true });
    });
  }

  private async cancel(tabId: string, runId: string): Promise<void> {
    const t = this.tabs.get(tabId);
    if (!t) return;
    // 돌고 있지 않으면 "전부 가져오기"를 그만두는 것이다.
    if (!t.busy) return this.expire(tabId, t, runId);
    if (t.busy.runId !== runId) return;
    t.busy.cancelled = true;
    try {
      await t.session?.cancel();
    } catch (e) {
      this.send({ type: "db.notice", tabId, message: `취소를 DB에 전하지 못했습니다. 쿼리가 계속 돌 수 있습니다: ${text(e)}` });
    }
  }

  private drop(t: Tab): void {
    this.unhold(t);
    t.session?.close();
    t.session = undefined;
    t.key = undefined;
  }

  /** 탭의 DB 연결을 닫는다. 소켓만 끊으면 DB에서 쿼리가 계속 돌 수 있어 먼저 중단한다. */
  private async close(tabId: string): Promise<void> {
    const t = this.tabs.get(tabId);
    if (!t) return;
    this.tabs.delete(tabId);
    t.closed = true;
    const { busy, session } = t;
    if (!busy && !t.held) return this.drop(t);
    if (busy) busy.cancelled = true;
    const stop = busy ? Promise.all([session?.cancel().catch(() => {}), busy.done]) : session?.discard().catch(() => {});
    await Promise.race([stop, new Promise((r) => setTimeout(r, CLOSE_WAIT_MS).unref?.())]);
    this.drop(t);
  }

  /** 창의 연결이 끊겼거나 앱을 끈다. */
  async closeAll(): Promise<void> {
    await Promise.all([...this.tabs.keys()].map((k) => this.close(k)));
  }
}
