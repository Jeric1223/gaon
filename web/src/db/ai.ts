// ⌘I로 AI에게 SQL을 쓰게 하는 상태. 저장하지 않는다. 답은 미리보기에만 두고, 사용자가 넣기 전에는 편집기를 바꾸지 않는다.
import { create } from "zustand";
import { type ClientMsg, DB_AI_MAX, type DbAiMode, type DbServerMsg } from "../../../shared/protocol";
import { type DbKind, splitSql } from "../../../shared/sql";

/** 답으로 바꿀 글. statement면 문장 전체가 그대로여야 한다. */
export interface Target {
  from: number;
  text: string;
  statement?: true;
}

export interface DbAsk {
  /** 요청 입력칸의 글. */
  ask: string;
  status: "input" | "running" | "done" | "error";
  /** "AI로 고치기"로 연 것: 실패한 문장과 오류. */
  fix?: { sql: string; error: string };
  requestId?: string;
  /** 없으면 커서 자리에 넣는다. */
  target?: Target;
  preview: string;
  answer?: { sql?: string; explain?: string };
  partial?: boolean;
  /** 실패한 이유나 넣지 못한 이유. */
  message?: string;
}

let sender: ((m: ClientMsg) => void) | undefined;
let connected = false;
export const bindDbAiSocket = (send: (m: ClientMsg) => void): void => void (sender = send);

export const useDbAi = create<{ asks: Record<string, DbAsk> }>()(() => ({ asks: {} }));

const put = (tabId: string, next: Partial<DbAsk>) =>
  useDbAi.setState((s) => (s.asks[tabId] ? { asks: { ...s.asks, [tabId]: { ...s.asks[tabId]!, ...next } } } : s));

export function openAsk(tabId: string, fix?: { sql: string; error: string }): void {
  const now = useDbAi.getState().asks[tabId];
  if (now && !fix) return;
  stopAsk(tabId);
  useDbAi.setState((s) => ({ asks: { ...s.asks, [tabId]: { ask: "", status: "input", preview: "", ...(fix ? { fix } : {}) } } }));
}

export const setAskText = (tabId: string, ask: string): void => put(tabId, { ask });

/** 도는 요청을 멈춘다. 입력칸은 둔다. */
function stopAsk(tabId: string): void {
  if (useDbAi.getState().asks[tabId]?.status === "running") sender?.({ type: "db.ai.stop", tabId });
}

export function closeAsk(tabId: string): void {
  if (!useDbAi.getState().asks[tabId]) return;
  stopAsk(tabId);
  useDbAi.setState((s) => {
    const { [tabId]: _, ...asks } = s.asks;
    return { asks };
  });
}

/** 지금의 선택(고치기면 실패한 문장)을 대상으로 요청한다. 앞의 요청은 서버가 멈춘다. */
export function sendAsk(tabId: string, connId: string, at: { doc: string; from: number; to: number; kind: DbKind }): void {
  const now = useDbAi.getState().asks[tabId];
  if (!now) return;
  const ask = now.ask.trim();
  let mode: DbAiMode = "write";
  let sql: string | undefined;
  let error: string | undefined;
  let target: Target | undefined;
  if (now.fix) {
    mode = "fix";
    sql = now.fix.sql;
    error = now.fix.error.slice(0, DB_AI_MAX.error);
    // 실패한 문장이 편집기에 하나만 있을 때만 그것을 바꾼다.
    const same = splitSql(at.doc, at.kind).filter((s) => s.text === sql);
    if (same.length === 1) target = { from: same[0]!.from, text: sql, statement: true };
  } else if (at.from !== at.to) {
    mode = "edit";
    sql = at.doc.slice(at.from, at.to);
    target = { from: at.from, text: sql };
  }
  if (mode !== "fix" && !ask) return;
  const long = ask.length > DB_AI_MAX.ask ? `요청은 ${DB_AI_MAX.ask.toLocaleString("ko-KR")}자까지입니다` : (sql?.length ?? 0) > DB_AI_MAX.sql ? `SQL은 ${DB_AI_MAX.sql.toLocaleString("ko-KR")}자까지입니다` : undefined;
  const failed = long ?? (connected ? undefined : "가온 서버와 연결이 끊겼습니다");
  if (failed) {
    stopAsk(tabId);
    return put(tabId, { status: "error", message: failed, preview: "", answer: undefined, requestId: undefined });
  }
  const requestId = crypto.randomUUID();
  put(tabId, { status: "running", requestId, target, preview: "", answer: undefined, partial: false, message: undefined });
  sender?.({ type: "db.ai.ask", tabId, requestId, connId, mode, ask, ...(sql === undefined ? {} : { sql }), ...(error === undefined ? {} : { error }) });
}

/** 답을 넣을 바꿈. 대상 글이 달라졌으면 null(덮어쓰지 않는다). */
export function applyAnswer(doc: string, target: Target | undefined, sql: string, head: number, kind: DbKind): { from: number; to: number; insert: string } | null {
  if (!target) {
    const at = Math.min(head, doc.length);
    return { from: at, to: at, insert: `${at > 0 && doc[at - 1] !== "\n" ? "\n" : ""}${sql}${at < doc.length && doc[at] !== "\n" ? "\n" : ""}` };
  }
  const { from, text } = target;
  let found: number[];
  if (target.statement) found = splitSql(doc, kind).filter((s) => s.text === text).map((s) => s.from);
  else if (doc.slice(from, from + text.length) === text) found = [from];
  else {
    found = [];
    for (let i = doc.indexOf(text); i !== -1; i = doc.indexOf(text, i + 1)) found.push(i);
  }
  // 앞을 고쳐 자리가 밀렸으면 같은 글이 하나만 있을 때 거기를 바꾼다.
  const at = found.includes(from) ? from : found.length === 1 ? found[0] : undefined;
  return at === undefined ? null : { from: at, to: at + text.length, insert: sql };
}

export const refuseInsert = (tabId: string): void => put(tabId, { message: "기다리는 동안 대상 글이 달라져 넣지 않았습니다. 다시 요청하세요" });

/** 지난 요청의 답은 버린다. */
export function routeDbAi(m: Extract<DbServerMsg, { type: "db.ai.text" | "db.ai.done" | "db.ai.error" }>): void {
  const now = useDbAi.getState().asks[m.tabId];
  if (!now || now.requestId !== m.requestId || now.status !== "running") return;
  if (m.type === "db.ai.text") return put(m.tabId, { preview: now.preview + m.delta });
  if (m.type === "db.ai.error") return put(m.tabId, { status: "error", message: m.message, preview: "" });
  put(m.tabId, { status: "done", answer: { sql: m.sql, explain: m.explain }, partial: m.partial });
}

/** 도는 요청을 이유와 함께 끝낸다(연결 끊김). */
export function failAsk(tabId: string, message: string): void {
  if (useDbAi.getState().asks[tabId]?.status !== "running") return;
  stopAsk(tabId);
  put(tabId, { status: "error", message, preview: "", requestId: undefined });
}

export function dbAiConnected(on: boolean): void {
  connected = on;
  if (!on) for (const tabId of Object.keys(useDbAi.getState().asks)) failAsk(tabId, "가온 서버와 연결이 끊겼습니다");
}
