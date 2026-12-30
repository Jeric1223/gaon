// ⌘I: 탭마다 AI 요청 하나. DB 탭의 세션과 상태를 나누지 않아 쿼리 실행·트랜잭션에 영향이 없다. 웹소켓은 모르고 보낼 함수만 받는다.
import { DB_AI_MAX, type DbClientMsg, type DbServerMsg } from "../../shared/protocol";
import { openDb } from "./catalog";
import type { OpenDb } from "./driver";
import { hide } from "./hide";
import { readSchema, renderSchema } from "./schema";
import type { DbConnectionStore } from "./store";
import { parseSqlAnswer, sqlPrompt } from "./writer";

/** AI를 한 번 부른다(도구 없음). 답 조각을 onText로 주고 전체를 돌려준다. */
export type SqlWriter = (prompt: string, o: { signal: AbortSignal; onText: (delta: string) => void }) => Promise<string>;

type Ask = Extract<DbClientMsg, { type: "db.ai.ask" }>;

const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;
const within = (v: unknown, max: number, what: string): string => {
  if (typeof v !== "string") throw new Error(`${what}이(가) 올바르지 않습니다`);
  if (v.length > max) throw new Error(`${what}은(는) ${max.toLocaleString("ko-KR")}자까지입니다`);
  return v;
};

export class DbAi {
  private tabs = new Map<string, { connId: string; ctl: AbortController }>();

  constructor(private store: DbConnectionStore, private send: (m: DbServerMsg) => void, private writer: SqlWriter, private open: OpenDb = openDb) {}

  stop(tabId: string): void {
    this.tabs.get(tabId)?.ctl.abort();
    this.tabs.delete(tabId);
  }

  stopConn(connId: string): void {
    for (const [tabId, t] of this.tabs) if (t.connId === connId) this.stop(tabId);
  }

  closeAll(): void {
    for (const tabId of this.tabs.keys()) this.stop(tabId);
  }

  /** 던지지 않는다. 멈춘 요청의 답은 보내지 않는다. */
  async ask(msg: Ask): Promise<void> {
    const { tabId, requestId, connId } = msg;
    if (!id(tabId) || !id(requestId) || !id(connId)) return this.send({ type: "error", message: "요청이 올바르지 않습니다" });
    this.stop(tabId);
    const ctl = new AbortController();
    this.tabs.set(tabId, { connId, ctl });
    const live = () => !ctl.signal.aborted;
    try {
      if (msg.mode !== "write" && msg.mode !== "edit" && msg.mode !== "fix") throw new Error("요청 종류가 올바르지 않습니다");
      const ask = within(msg.ask, DB_AI_MAX.ask, "요청").trim();
      const sql = msg.mode === "write" ? undefined : within(msg.sql, DB_AI_MAX.sql, "SQL");
      const error = msg.mode === "fix" ? within(msg.error, DB_AI_MAX.error, "오류") : undefined;
      if (msg.mode !== "fix" && !ask) throw new Error("요청을 적어 주세요");
      const { config, password } = await this.store.get(connId);
      const schema = renderSchema(await readSchema(config, password, { text: [ask, sql, error].filter(Boolean).join("\n") }, this.open));
      if (!live()) return;
      const prompt = sqlPrompt({ kind: config.kind, schema: schema.text, partial: schema.partial, mode: msg.mode, ask, sql, error: error && hide(error, config, password) });
      const answer = await this.writer(prompt, { signal: ctl.signal, onText: (delta) => live() && this.send({ type: "db.ai.text", tabId, requestId, delta }) });
      if (!live()) return;
      if (!answer.trim()) throw new Error("AI가 빈 답을 보냈습니다");
      this.send({ type: "db.ai.done", tabId, requestId, ...parseSqlAnswer(answer), ...(schema.partial ? { partial: true as const } : {}) });
    } catch (e) {
      if (live()) this.send({ type: "db.ai.error", tabId, requestId, message: e instanceof Error && e.message ? e.message : String(e) });
    } finally {
      if (this.tabs.get(tabId)?.ctl === ctl) this.tabs.delete(tabId);
    }
  }
}
