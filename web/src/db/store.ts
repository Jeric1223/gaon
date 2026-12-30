import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ClientMsg, DbCell, DbConfig, DbConnection, DbServerMsg, DbTreeItem } from "../../../shared/protocol";
import { bindDbAiSocket, closeAsk, dbAiConnected, failAsk, routeDbAi } from "./ai";

/** "전부 가져오기"가 한 번에 받는 행 수. 다 그린 뒤에 다음 묶음을 달라고 해 서버와 화면이 밀리지 않는다. */
const CHUNK = 5000;

/** 실행한 문장 하나와 그 결과. */
export interface DbRun {
  runId: string;
  sql: string;
  status: "running" | "done" | "error";
  /** 보낸 취소의 답을 기다린다. */
  cancelling?: boolean;
  /** null이면 결과 표가 없는 문장. */
  columns?: string[] | null;
  /** 이어 받으면 같은 배열에 더한다. 바뀐 것은 DbRun 객체로 안다. */
  rows: DbCell[][];
  more?: boolean;
  /** "전부 가져오기"로 이어 받는 중. */
  loading?: boolean;
  ms?: number;
  affected?: number;
  /** 결과 밑에 보일 덧붙임. */
  note?: string;
  error?: string;
  cancelled?: boolean;
  /** 연결이 끊겨 끝났다. SQL을 고칠 일이 아니다. */
  lost?: boolean;
}

export interface DbTab {
  connId?: string;
  sql: string;
  runs: DbRun[];
  /** 보고 있는 결과. */
  shown: number;
  /** 아직 실행하지 않은 뒤 문장들. */
  queue: string[];
  /** 이번 실행의 위험한 쿼리를 사용자가 확인했다(또는 확인을 꺼 두었다). 아니면 서버가 거절한다. */
  confirmed?: boolean;
  /** 접속이 끊겼다 같은 탭 전체의 알림. */
  notice?: string;
}

export interface TreeNode {
  items?: DbTreeItem[];
  error?: string;
  loading?: boolean;
  open?: boolean;
}

export type FormState = { requestId: string; busy: "save" | "test" } | { saved?: string; version?: string; error?: string };

interface DbState {
  connections: DbConnection[] | null;
  listError?: string;
  tabs: Record<string, DbTab>;
  /** 키는 treeKey. */
  tree: Record<string, TreeNode>;
  form: FormState | null;
  /** 워크스페이스(프로젝트)의 채팅 AI에게 조회를 허용한 접속 id. */
  access: Record<string, string[]>;
  loadAccess(workspaceId: string): void;
  setAccess(workspaceId: string, connId: string, allow: boolean): void;
  /** 열기 전의 탭에 접속과 SQL을 채운다. 실행하지 않는다. */
  seed(tabId: string, connId: string, sql: string): void;
  /** 위험한 쿼리를 실행하기 전에 묻는다. 설정에서 끈다. 다음 실행에도 유지한다. */
  confirmDanger: boolean;
  setConfirmDanger(on: boolean): void;
  loadConnections(): void;
  choose(tabId: string, connId: string): void;
  setSql(tabId: string, sql: string): void;
  loadTree(connId: string, schema?: string, table?: string): void;
  toggleTree(connId: string, schema?: string, table?: string): void;
  /** 문장들을 차례로 실행한다. 하나가 실패하면 멈춘다. */
  run(tabId: string, statements: string[], confirmed: boolean): void;
  cancel(tabId: string): void;
  fetchAll(tabId: string): void;
  show(tabId: string, index: number): void;
  dismissNotice(tabId: string): void;
  submitForm(kind: "save" | "test", config: DbConfig, password: string, id?: string): void;
  clearForm(): void;
  remove(connId: string): void;
  /** 탭을 닫았다. 쓰던 SQL과 결과도 버린다. */
  close(tabId: string): void;
  /** 워크스페이스를 닫았다. SQL은 남기고 DB 연결만 닫는다. */
  suspend(tabIds: string[]): void;
}

let sender: ((m: ClientMsg) => void) | undefined;
let connected = false;
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const newId = () => crypto.randomUUID();

export const treeKey = (connId: string, schema?: string, table?: string) => JSON.stringify([connId, schema, table].filter((x) => x !== undefined));
const EMPTY: DbTab = { sql: "", runs: [], shown: 0, queue: [] };
export const tabOf = (s: Pick<DbState, "tabs">, tabId: string): DbTab => s.tabs[tabId] ?? EMPTY;
export const runningOf = (t: DbTab): DbRun | undefined => t.runs.find((r) => r.status === "running");
/** 도는 일이 있는가(이어 받기 포함). */
export const busyOf = (t: DbTab): boolean => t.runs.some((r) => r.status === "running" || r.loading);

/** 탭 이름: 고른 접속의 이름. */
export function dbLabel(s: Pick<DbState, "tabs" | "connections">, tabId: string): string {
  const id = s.tabs[tabId]?.connId;
  return s.connections?.find((c) => c.id === id)?.name ?? "데이터베이스";
}
/** 탭 이름 전부. 하나라도 바뀌면 값이 달라진다. */
export const dbLabels = (s: DbState): string => Object.keys(s.tabs).map((id) => dbLabel(s, id)).join("\n");

/** 메인 스토어가 소켓을 만든 뒤 연결한다(서로 import하지 않으려고). */
export function bindDbSocket(send: (m: ClientMsg) => void): void {
  sender = send;
  bindDbAiSocket(send);
}

const skipped = (n: number) => (n ? `뒤의 문장 ${n}개는 실행하지 않았습니다` : undefined);
const join = (...notes: (string | undefined | false)[]) => notes.filter(Boolean).join(" · ") || undefined;
const MAYBE = "쿼리가 실행됐을 수도 있으니 확인한 뒤 다시 실행하세요";

export const useDb = create<DbState>()(persist((set, get) => {
  const tab = (tabId: string, fn: (t: DbTab) => DbTab) => set((s) => ({ tabs: { ...s.tabs, [tabId]: fn(tabOf(s, tabId)) } }));
  const node = (key: string, fn: (n: TreeNode) => TreeNode) => set((s) => ({ tree: { ...s.tree, [key]: fn(s.tree[key] ?? {}) } }));
  return {
    connections: null,
    tabs: {},
    tree: {},
    form: null,
    access: {},
    loadAccess: (workspaceId) => sender?.({ type: "db.access.get", workspaceId }),
    setAccess: (workspaceId, connId, allow) => sender?.({ type: "db.access.set", workspaceId, connId, allow }),
    seed: (tabId, connId, sql) => tab(tabId, (t) => ({ ...t, connId, sql })),
    confirmDanger: true,
    setConfirmDanger: (confirmDanger) => set({ confirmDanger }),
    loadConnections: () => sender?.({ type: "db.list" }),
    choose(tabId, connId) {
      // 다른 접속의 구조로 물은 답은 쓸 수 없다.
      if (tabOf(get(), tabId).connId !== connId) closeAsk(tabId);
      tab(tabId, (t) => ({ ...t, connId }));
      if (!get().tree[treeKey(connId)]?.items) get().loadTree(connId);
    },
    setSql: (tabId, sql) => tab(tabId, (t) => ({ ...t, sql })),
    loadTree(connId, schema, table) {
      if (!connected) return;
      node(treeKey(connId, schema, table), (n) => ({ ...n, loading: true, error: undefined }));
      sender?.({ type: "db.tree", connId, ...(schema === undefined ? {} : { schema }), ...(table === undefined ? {} : { table }) });
    },
    toggleTree(connId, schema, table) {
      const key = treeKey(connId, schema, table);
      const n = get().tree[key] ?? {};
      node(key, (x) => ({ ...x, open: !x.open }));
      if (!n.open && !n.items && !n.loading) get().loadTree(connId, schema, table);
    },
    run(tabId, statements, confirmed) {
      const t = tabOf(get(), tabId);
      if (!statements.length || !t.connId || busyOf(t)) return;
      if (!connected) return tab(tabId, (x) => ({ ...x, notice: "가온 서버와 연결이 끊겨 실행하지 않았습니다. 잠시 뒤 다시 실행하세요" }));
      tab(tabId, (x) => ({ ...x, runs: [], shown: 0, queue: statements, confirmed, notice: undefined }));
      startNext(tabId);
    },
    cancel(tabId) {
      const t = tabOf(get(), tabId);
      const r = t.runs.find((x) => x.status === "running" || x.loading);
      if (!r || r.cancelling) return;
      patch(tabId, r.runId, (x) => ({ ...x, cancelling: true }));
      sender?.({ type: "db.cancel", tabId, runId: r.runId });
    },
    fetchAll(tabId) {
      const t = tabOf(get(), tabId);
      const r = t.runs[t.shown];
      if (!r?.more || busyOf(t)) return;
      patch(tabId, r.runId, (x) => ({ ...x, loading: true, note: undefined }));
      sender?.({ type: "db.more", tabId, runId: r.runId, count: CHUNK });
    },
    show: (tabId, shown) => tab(tabId, (t) => ({ ...t, shown })),
    dismissNotice: (tabId) => tab(tabId, (t) => ({ ...t, notice: undefined })),
    submitForm(kind, config, password, id) {
      if (!connected) return set({ form: { error: "가온 서버와 연결이 끊겼습니다" } });
      const requestId = newId();
      set({ form: { requestId, busy: kind } });
      sender?.({ type: kind === "save" ? "db.save" : "db.test", requestId, config, password, ...(id ? { id } : {}) });
    },
    clearForm: () => set({ form: null }),
    remove: (connId) => sender?.({ type: "db.delete", id: connId }),
    close(tabId) {
      closeAsk(tabId);
      sender?.({ type: "db.close", tabId });
      set((s) => {
        const { [tabId]: _, ...tabs } = s.tabs;
        return { tabs };
      });
    },
    suspend(tabIds) {
      for (const tabId of tabIds) {
        if (!get().tabs[tabId]) continue;
        closeAsk(tabId);
        sender?.({ type: "db.close", tabId });
        tab(tabId, (t) => ({ ...t, runs: [], shown: 0, queue: [], notice: undefined }));
      }
    },
  };
}, {
  name: "gaon.db",
  storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)),
  // 결과는 저장하지 않는다. 다시 켜면 접속과 SQL만 돌아온다.
  partialize: (s) => ({ confirmDanger: s.confirmDanger, tabs: Object.fromEntries(Object.entries(s.tabs).map(([id, t]) => [id, { connId: t.connId, sql: t.sql }])) }),
  merge: (saved, now) => {
    const s = (saved ?? {}) as { confirmDanger?: unknown; tabs?: Record<string, { connId?: string; sql?: string }> };
    return {
      ...now,
      ...(typeof s.confirmDanger === "boolean" ? { confirmDanger: s.confirmDanger } : {}),
      tabs: Object.fromEntries(Object.entries(s.tabs ?? {}).map(([id, t]) => [id, { ...EMPTY, sql: t.sql ?? "", ...(t.connId ? { connId: t.connId } : {}) }])),
    };
  },
}));

/** 줄의 첫 문장을 실행한다. */
function startNext(tabId: string): void {
  const t = tabOf(useDb.getState(), tabId);
  const [sql, ...queue] = t.queue;
  if (sql === undefined || !t.connId) return;
  const runId = newId();
  // 다음 문장을 실행하면 서버는 멈춰 둔 앞 결과를 버린다.
  const { runs } = stopRows(t);
  useDb.setState((s) => ({ tabs: { ...s.tabs, [tabId]: { ...t, queue, runs: [...runs, { runId, sql, status: "running", rows: [] }], shown: runs.length } } }));
  sender?.({ type: "db.run", tabId, runId, connId: t.connId, sql, ...(t.confirmed ? { confirmed: true } : {}) });
}

function patch(tabId: string, runId: string, fn: (r: DbRun) => DbRun): void {
  useDb.setState((s) => {
    const t = s.tabs[tabId];
    if (!t?.runs.some((r) => r.runId === runId)) return s;
    return { tabs: { ...s.tabs, [tabId]: { ...t, runs: t.runs.map((r) => (r.runId === runId ? fn(r) : r)) } } };
  });
}

/** 메인 스토어가 받은 db.* 메시지를 넘긴다. 이미 닫은 탭이나 지난 실행의 답은 버린다. */
export function routeDb(m: Exclude<DbServerMsg, { type: "error" }>): void {
  if (m.type === "db.ai.text" || m.type === "db.ai.done" || m.type === "db.ai.error") return routeDbAi(m);
  const s = useDb.getState();
  if (m.type === "db.access") return void useDb.setState({ access: { ...s.access, [m.workspaceId]: m.connIds } });
  switch (m.type) {
    case "db.list": {
      // 고치거나 지운 접속의 목록은 다시 읽어야 한다.
      const before = new Map((s.connections ?? []).map((c) => [c.id, JSON.stringify(c)]));
      const same = new Set(m.list.filter((c) => s.connections === null || before.get(c.id) === JSON.stringify(c)).map((c) => c.id));
      return void useDb.setState({ connections: m.list, listError: m.error, tree: Object.fromEntries(Object.entries(s.tree).filter(([k]) => same.has((JSON.parse(k) as string[])[0]!))) });
    }
    case "db.form":
      if (!s.form || !("busy" in s.form) || s.form.requestId !== m.requestId) return;
      return void useDb.setState({ form: { saved: m.saved, version: m.version, error: m.error } });
    case "db.tree": {
      const key = treeKey(m.connId, m.schema, m.table);
      const n = s.tree[key];
      return void useDb.setState({ tree: { ...s.tree, [key]: { ...n, loading: false, items: m.items ?? n?.items, error: m.error } } });
    }
    case "db.lost":
      failAsk(m.tabId, "DB 연결이 끊겨 멈췄습니다");
      if (s.tabs[m.tabId]) useDb.setState({ tabs: { ...s.tabs, [m.tabId]: stopRows({ ...s.tabs[m.tabId]!, notice: "DB 연결이 끊겼습니다. 다음 실행 때 다시 접속합니다. 끝내지 않은 트랜잭션과 임시 테이블은 사라졌습니다" }) } });
      return;
    case "db.notice":
      if (s.tabs[m.tabId]) useDb.setState({ tabs: { ...s.tabs, [m.tabId]: { ...s.tabs[m.tabId]!, notice: m.message } } });
      return;
  }
  const t = s.tabs[m.tabId];
  const r = t?.runs.find((x) => x.runId === m.runId);
  if (!t || !r) return;
  if (m.type === "db.rows") {
    for (const row of m.rows) r.rows.push(row);
    const on = m.more && !!r.loading && !r.cancelling;
    patch(m.tabId, m.runId, (x) => ({ ...x, more: m.more, loading: on, cancelling: undefined, ...(m.stopped ? { note: `처음 ${x.rows.length}행만 받고 멈췄습니다. 모두 보려면 다시 실행하세요` } : {}) }));
    if (on) sender?.({ type: "db.more", tabId: m.tabId, runId: m.runId, count: CHUNK });
    // 취소가 묶음 사이에 닿았으면 남은 결과를 버리게 한다.
    else if (m.more && r.cancelling) sender?.({ type: "db.cancel", tabId: m.tabId, runId: m.runId });
    return;
  }
  if (m.type === "db.error") {
    // 이미 받은 행은 남긴다.
    const got = r.status === "done";
    const note = join(got && `처음 ${r.rows.length}행만 받고 멈췄습니다`, m.lost && `DB 연결이 끊겼습니다${got ? "" : `. ${MAYBE}`}`, skipped(t.queue.length));
    patch(m.tabId, m.runId, (x) => ({ ...x, status: got ? "done" : "error", loading: false, more: false, cancelling: undefined, ...(m.cancelled ? { cancelled: true } : {}), ...(m.lost ? { lost: true } : {}), ...(got && m.cancelled ? {} : { error: m.message }), note }));
    useDb.setState((x) => ({ tabs: { ...x.tabs, [m.tabId]: { ...x.tabs[m.tabId]!, queue: [] } } }));
    return;
  }
  const halted = r.cancelling ? t.queue.length : 0;
  patch(m.tabId, m.runId, (x) => ({
    ...x, status: "done", columns: m.columns, rows: m.rows, more: m.more, ms: m.ms, affected: m.affected, cancelling: undefined,
    note: join(m.cancelMissed && "취소를 보냈지만 DB는 완료로 답했습니다", m.hiddenSets ? `결과 표 ${m.hiddenSets + 1}개 가운데 첫 표만 보여 줍니다` : undefined, skipped(halted)),
  }));
  if (halted) useDb.setState((x) => ({ tabs: { ...x.tabs, [m.tabId]: { ...x.tabs[m.tabId]!, queue: [] } } }));
  else startNext(m.tabId);
}

/** 멈춰 둔 결과를 더 받을 수 없게 됐다. */
function stopRows(t: DbTab): DbTab {
  return { ...t, runs: t.runs.map((r) => (r.more ? { ...r, more: false, loading: false, cancelling: undefined, note: join(r.note, `처음 ${r.rows.length}행만 받고 멈췄습니다. 모두 보려면 다시 실행하세요`) } : r)) };
}

/** 가온 서버와의 연결. 끊기면 서버가 DB 연결을 모두 닫으므로 도는 쿼리의 결과를 알 수 없다. */
export function dbConnected(on: boolean): void {
  connected = on;
  dbAiConnected(on);
  if (on) return;
  useDb.setState((s) => ({
    form: s.form && "busy" in s.form ? { error: "가온 서버와 연결이 끊겼습니다" } : s.form,
    tree: Object.fromEntries(Object.entries(s.tree).map(([k, n]) => [k, n.loading ? { ...n, loading: false, error: "가온 서버와 연결이 끊겼습니다" } : n])),
    tabs: Object.fromEntries(
      Object.entries(s.tabs).map(([id, t]) => {
        const stopped = stopRows(t);
        return [id, { ...stopped, queue: [], runs: stopped.runs.map((r) => (r.status === "running" ? { ...r, status: "error" as const, lost: true, cancelling: undefined, error: "가온 서버와 연결이 끊겼습니다", note: join(MAYBE, skipped(t.queue.length)) } : r)) }];
      }),
    ),
  }));
}
