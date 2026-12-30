import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { ChevronRight, Columns3, Copy, Database, Eye, KeyRound, Pencil, Play, Plus, RotateCw, Square, Table2, Trash2, X } from "lucide-react";
import { cn } from "@/lib/class-names";
import type { DbConnection } from "../../../../shared/protocol";
import { type Danger, dangerOf, splitSql, statementAt } from "../../../../shared/sql";
import { toCsv } from "../../csv";
import { applyAnswer, closeAsk, openAsk, refuseInsert, sendAsk, useDbAi } from "../../db/ai";
import { sqlLanguage } from "../../db/complete";
import { busyOf, type DbRun, tabOf, treeKey, useDb } from "../../db/store";
import { useShellUi } from "../../shellUi";
import { MAX_QUOTED_ROWS, quoteResult } from "../../db/toChat";
import { useStore } from "../../store";
import { CodeEditor, type EditorApi } from "../CodeEditor";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { AskBar } from "./AskBar";
import { ConnectionDialog } from "./ConnectionDialog";
import { ResultGrid } from "./ResultGrid";

const DANGER: Record<Danger, string> = {
  update: "WHERE가 없어 테이블의 모든 행을 바꿉니다",
  delete: "WHERE가 없어 테이블의 모든 행을 지웁니다",
  drop: "구조와 데이터를 지웁니다",
  truncate: "테이블의 모든 행을 비웁니다",
};

/** 데이터베이스 탭: 접속 고르기, 테이블 목록, SQL 편집기, 결과. 상태는 db/store에 있어 다른 탭에 다녀와도 남는다. */
export function DatabaseTab({ workspaceId, tabId }: { workspaceId: string; tabId: string }) {
  const tab = useDb((s) => tabOf(s, tabId));
  const connections = useDb((s) => s.connections);
  const listError = useDb((s) => s.listError);
  const confirmDanger = useDb((s) => s.confirmDanger);
  const vimMode = useShellUi((s) => s.vimMode);
  const db = useDb.getState();
  const conn = connections?.find((c) => c.id === tab.connId);
  const busy = busyOf(tab);
  const [form, setForm] = useState<{ conn?: DbConnection } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [ask, setAsk] = useState<{ statements: string[]; danger: { sql: string; why: Danger }[] } | null>(null);
  const [ratio, setRatio] = useState(0.45);
  const body = useRef<HTMLDivElement>(null);
  const cursor = useRef({ from: 0, to: 0, head: 0 });
  const editor = useRef<EditorApi | null>(null);
  const [selected, setSelected] = useState(false);
  const [askFocus, setAskFocus] = useState(0);
  // 일반 채팅에는 프로젝트가 없어 AI 조회를 허용하지 않는다.
  const project = useStore((s) => !s.workspaces.find((w) => w.id === workspaceId)?.chat);
  const allowed = useDb((s) => !!conn && !!s.access[workspaceId]?.includes(conn.id));
  const [allowing, setAllowing] = useState(false);
  // 접속이 바뀔 때만 새로 만든다.
  const language = useMemo(() => sqlLanguage(conn), [conn?.id, conn?.kind, conn?.database]);
  // 저장한 접속 목록만 읽는다. DB에는 붙지 않는다.
  useEffect(() => db.loadConnections(), []);
  // 접속을 바꾸거나 지우면 허용도 없어진다.
  useEffect(() => db.loadAccess(workspaceId), [workspaceId, connections]);

  const run = () => {
    if (!conn || busy) return;
    const { from, to, head } = cursor.current;
    const statements = from !== to ? splitSql(tab.sql.slice(from, to), conn.kind).map((s) => s.text) : [statementAt(tab.sql, head, conn.kind)?.text].filter((s) => s !== undefined);
    if (!statements.length) return;
    const danger = statements.flatMap((sql) => {
      const why = dangerOf(sql, conn.kind);
      return why ? [{ sql, why }] : [];
    });
    if (danger.length && confirmDanger) return setAsk({ statements, danger });
    db.run(tabId, statements, danger.length > 0);
  };

  const openBar = (fix?: { sql: string; error: string }) => {
    if (!conn) return;
    openAsk(tabId, fix);
    setAskFocus((n) => n + 1);
    // "AI로 고치기"는 누른 것이 곧 요청이다.
    if (fix) send();
  };
  const send = () => {
    if (conn) sendAsk(tabId, conn.id, { doc: useDb.getState().tabs[tabId]?.sql ?? "", ...cursor.current, kind: conn.kind });
  };
  const insert = () => {
    const ask = useDbAi.getState().asks[tabId];
    const sql = ask?.status === "done" ? ask.answer?.sql : undefined;
    if (!sql || !conn || !editor.current) return;
    const change = applyAnswer(useDb.getState().tabs[tabId]?.sql ?? "", ask!.target, sql, editor.current.head(), conn.kind);
    if (!change) return refuseInsert(tabId);
    editor.current.replace(change);
    closeAsk(tabId);
    editor.current.focus();
  };

  const onDivider = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const area = body.current!.getBoundingClientRect();
    el.setPointerCapture(e.pointerId);
    const move = (ev: globalThis.PointerEvent) => setRatio(Math.min(0.85, Math.max(0.15, (ev.clientY - area.top) / area.height)));
    const up = () => (el.removeEventListener("pointermove", move), el.removeEventListener("pointerup", up));
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  return (
    <div className="db-tab">
      <div className="db-head">
        <Select value={conn?.id ?? ""} onValueChange={(id) => db.choose(tabId, id)} disabled={busy || !connections?.length}>
          <SelectTrigger aria-label="접속" className="h-7 w-56 text-sm"><SelectValue placeholder={connections?.length === 0 ? "저장한 접속이 없습니다" : "접속 고르기"} /></SelectTrigger>
          <SelectContent position="popper" className="max-h-64">
            {connections?.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button variant="ghost" size="icon-sm" tooltip="새 접속" aria-label="새 접속" onClick={() => setForm({})}><Plus /></Button>
        {conn && (
          <>
            <Button variant="ghost" size="icon-sm" tooltip="접속 수정" aria-label="접속 수정" disabled={busy} onClick={() => setForm({ conn })}><Pencil /></Button>
            <Button variant="ghost" size="icon-sm" tooltip="접속 삭제" aria-label="접속 삭제" disabled={busy} onClick={() => setRemoving(true)}><Trash2 /></Button>
            <span className="db-where" title={`${conn.user}@${conn.host}:${conn.port}/${conn.database}`}>{conn.user}@{conn.host}:{conn.port}{conn.database && `/${conn.database}`}</span>
            {conn.readOnly && <span className="db-badge">읽기 전용</span>}
          </>
        )}
        <span className="flex-1" />
        {conn && project && (
          <label className="db-allow">
            <Switch size="compact" checked={allowed} aria-label="이 프로젝트의 AI에게 조회 허용" onCheckedChange={(on) => (on ? setAllowing(true) : db.setAccess(workspaceId, conn.id, false))} />
            AI 조회 허용
          </label>
        )}
        {busy ? (
          <Button size="sm" variant="outline" className="h-7" disabled={tab.runs.some((r) => r.cancelling)} onClick={() => db.cancel(tabId)}><Square />{tab.runs.some((r) => r.cancelling) ? "취소하는 중…" : "취소"}</Button>
        ) : (
          <Button size="sm" className="h-7" disabled={!conn || !tab.sql.trim()} onClick={run}><Play />실행 <kbd>⌘↵</kbd></Button>
        )}
      </div>
      {listError && <p className="db-alert" role="alert">{listError}</p>}
      {tab.notice && (
        <p className="db-alert" role="status">
          <span className="flex-1">{tab.notice}</span>
          <button aria-label="알림 닫기" onClick={() => db.dismissNotice(tabId)}><X className="size-3.5" /></button>
        </p>
      )}
      <div className="db-body">
        {conn && <Tree conn={conn} />}
        <div ref={body} className="db-main">
          <div className="db-editor" style={{ flexBasis: `${ratio * 100}%` }}>
            <CodeEditor
              path="SQL"
              language={language}
              value={tab.sql}
              readOnly={false}
              vimMode={vimMode}
              onChange={(sql) => db.setSql(tabId, sql)}
              onSave={() => {}}
              onRun={run}
              onSelect={(s) => ((cursor.current = s), setSelected(s.from !== s.to))}
              onAsk={() => openBar()}
              api={editor}
            />
          </div>
          {conn && <AskBar tabId={tabId} selected={selected} focus={askFocus} onSend={send} onInsert={insert} onClose={() => editor.current?.focus()} />}
          <div className="db-divider" role="separator" aria-orientation="horizontal" onPointerDown={onDivider} />
          <Results tabId={tabId} hasConnection={!!conn} loaded={connections !== null} onNew={() => setForm({})} onFix={conn ? openBar : undefined} connName={conn?.name} />
        </div>
      </div>
      {allowing && conn && (
        <Dialog open onOpenChange={(o) => !o && setAllowing(false)}>
          <DialogContent aria-describedby={undefined}>
            <DialogHeader><DialogTitle>이 프로젝트의 AI에게 “{conn.name}” 조회를 허용할까요?</DialogTitle></DialogHeader>
            <p className="text-sm">AI가 조회한 결과와 테이블 구조가 AI 모델로 전송됩니다.</p>
            <p className="text-sm text-muted-foreground">조회는 읽기 전용으로 실행하지만, 운영 DB에는 조회 전용 계정을 쓰세요. 이 뒤에 새로 여는 Claude 채팅부터 쓸 수 있습니다.</p>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setAllowing(false)}>취소</Button>
              <Button size="sm" onClick={() => (db.setAccess(workspaceId, conn.id, true), setAllowing(false))}>허용</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {form && <ConnectionDialog conn={form.conn} onClose={(saved) => (setForm(null), saved && saved !== tab.connId && db.choose(tabId, saved))} />}
      {removing && conn && (
        <Dialog open onOpenChange={(o) => !o && setRemoving(false)}>
          <DialogContent aria-describedby={undefined}>
            <DialogHeader><DialogTitle>“{conn.name}” 접속을 삭제할까요?</DialogTitle></DialogHeader>
            <p className="text-sm text-muted-foreground">저장한 접속정보와 비밀번호를 지웁니다. 데이터베이스의 내용은 그대로입니다.</p>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setRemoving(false)}>취소</Button>
              <Button variant="destructive" size="sm" onClick={() => (db.remove(conn.id), setRemoving(false))}>삭제</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {ask && conn && (
        <Dialog open onOpenChange={(o) => !o && setAsk(null)}>
          <DialogContent aria-describedby={undefined}>
            <DialogHeader><DialogTitle>이 쿼리를 실행할까요?</DialogTitle></DialogHeader>
            <p className="text-sm"><strong>{conn.name}</strong> <span className="text-muted-foreground">{conn.host}{conn.database && ` / ${conn.database}`}</span></p>
            <ul className="db-danger">
              {ask.danger.map((d, i) => (
                <li key={i}>
                  <pre>{d.sql}</pre>
                  <p>{DANGER[d.why]}</p>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">실행하면 되돌리기 어렵습니다. 이 확인은 설정 &gt; 데이터베이스에서 끌 수 있습니다.</p>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setAsk(null)}>취소</Button>
              <Button variant="destructive" size="sm" onClick={() => (setAsk(null), db.run(tabId, ask.statements, true))}>실행</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function Tree({ conn }: { conn: DbConnection }) {
  const root = useDb((s) => s.tree[treeKey(conn.id)]);
  const reload = () => {
    const { tree, loadTree } = useDb.getState();
    // 펼쳐 둔 것까지 다시 읽는다.
    for (const [key, n] of Object.entries(tree)) {
      const [id, schema, table] = JSON.parse(key) as string[];
      if (id === conn.id && schema !== undefined && n.open) loadTree(id, schema, table);
    }
    loadTree(conn.id);
  };
  return (
    <nav className="db-tree" aria-label="테이블 목록">
      <div className="db-tree-head">
        <span>{conn.kind === "mysql" ? "데이터베이스" : "스키마"}</span>
        {root && <Button variant="ghost" size="icon-sm" tooltip="목록 다시 읽기" aria-label="목록 다시 읽기" disabled={root.loading} onClick={reload}><RotateCw className={cn(root.loading && "animate-spin")} /></Button>}
      </div>
      {root ? <Branch connId={conn.id} depth={0} /> : <Button variant="outline" size="sm" className="mx-2" onClick={reload}>목록 불러오기</Button>}
    </nav>
  );
}

function Branch({ connId, schema, table, depth }: { connId: string; schema?: string; table?: string; depth: number }) {
  const n = useDb((s) => s.tree[treeKey(connId, schema, table)]);
  const pad = { paddingLeft: 8 + depth * 14 };
  if (n?.error) return <p className="db-tree-error" style={pad} role="alert">{n.error}</p>;
  if (!n?.items) return <p className="db-tree-state" style={pad}>불러오는 중…</p>;
  if (!n.items.length) return <p className="db-tree-state" style={pad}>없음</p>;
  return (
    <ul>
      {n.items.map((i) =>
        table !== undefined ? (
          <li key={i.name} className="db-tree-row" style={pad} title={`${i.name} ${i.type ?? ""}${i.nullable ? "" : " NOT NULL"}${i.pk ? " PRIMARY KEY" : ""}`}>
            {i.pk ? <KeyRound /> : <Columns3 />}
            <span className="truncate">{i.name}</span>
            <small>{i.type}</small>
          </li>
        ) : (
          <Folder key={i.name} connId={connId} schema={schema ?? i.name} table={schema === undefined ? undefined : i.name} name={i.name} view={i.view} depth={depth} />
        ),
      )}
    </ul>
  );
}

function Folder({ connId, schema, table, name, view, depth }: { connId: string; schema: string; table?: string; name: string; view?: true; depth: number }) {
  const open = useDb((s) => !!s.tree[treeKey(connId, schema, table)]?.open);
  const Icon = table === undefined ? Database : view ? Eye : Table2;
  return (
    <li>
      <button className="db-tree-row" style={{ paddingLeft: 8 + depth * 14 }} aria-expanded={open} title={name} onClick={() => useDb.getState().toggleTree(connId, schema, table)}>
        <ChevronRight className={cn("transition-transform", open && "rotate-90")} />
        <Icon />
        <span className="truncate">{name}</span>
      </button>
      {open && <Branch connId={connId} schema={schema} table={table} depth={depth + 1} />}
    </li>
  );
}

const oneLine = (sql: string) => sql.replace(/\s+/g, " ").slice(0, 40);
const count = (n: number) => n.toLocaleString("ko-KR");

function Results({ tabId, hasConnection, loaded, onNew, onFix, connName }: { tabId: string; hasConnection: boolean; loaded: boolean; onNew: () => void; onFix?: (fix: { sql: string; error: string }) => void; connName?: string }) {
  const tab = useDb((s) => tabOf(s, tabId));
  const r = tab.runs[tab.shown];
  if (!r)
    return (
      <div className="db-results db-empty">
        {hasConnection || !loaded ? (
          <p>⌘↵로 커서가 있는 문장을 실행합니다. 글을 선택하면 선택한 문장을 차례로 실행합니다.</p>
        ) : (
          <>
            <p>접속을 고르거나 새로 만드세요.</p>
            <Button size="sm" variant="outline" onClick={onNew}><Plus />새 접속</Button>
          </>
        )}
      </div>
    );
  return (
    <div className="db-results">
      {tab.runs.length > 1 && (
        <div className="db-runs" role="group" aria-label="실행한 문장">
          {tab.runs.map((x, i) => (
            <button key={x.runId} aria-pressed={i === tab.shown} data-status={x.status} title={x.sql} onClick={() => useDb.getState().show(tabId, i)}>{i + 1}. {oneLine(x.sql)}</button>
          ))}
        </div>
      )}
      <div className="db-output">
        {r.status === "running" ? <p className="db-message">실행하는 중…</p> : r.columns ? <ResultGrid key={r.runId} columns={r.columns} rows={r.rows} /> : r.error ? <pre className="db-message db-error" role="alert">{r.cancelled ? `취소했습니다\n${r.error}` : r.error}</pre> : <p className="db-message">완료했습니다{r.affected === undefined ? "" : `. 영향받은 행 ${count(r.affected)}개`}</p>}
      </div>
      <Status tabId={tabId} run={r} busy={busyOf(tab)} onFix={r.status === "error" && !r.cancelled && !r.lost && onFix ? () => onFix({ sql: r.sql, error: r.error ?? "" }) : undefined} connName={connName} />
    </div>
  );
}

function Status({ tabId, run: r, busy, onFix, connName }: { tabId: string; run: DbRun; busy: boolean; onFix?: () => void; connName?: string }) {
  const [withRows, setWithRows] = useState(false);
  const [copied, setCopied] = useState("");
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(""), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  const csv = useMemo(() => () => toCsv(r.columns ?? [], r.rows), [r]);
  return (
    <div className="db-status" role="status">
      {r.columns && <span>{count(r.rows.length)}행{r.more ? " · 더 있음" : ""}</span>}
      {r.ms !== undefined && <span>{r.ms < 1000 ? `${r.ms}ms` : `${(r.ms / 1000).toFixed(1)}초`}</span>}
      {r.columns && r.error && <span className="db-error">{r.error}</span>}
      {r.note && <span className="db-note">{r.note}</span>}
      <span className="flex-1" />
      {onFix && <Button size="xs" variant="outline" onClick={onFix}>AI로 고치기</Button>}
      {r.status !== "running" && connName && (
        <>
          {!!r.columns && r.rows.length > 0 && (
            <label className="db-allow">
              <input type="checkbox" checked={withRows} onChange={(e) => setWithRows(e.target.checked)} />
              행도 넣기({MAX_QUOTED_ROWS}행까지)
            </label>
          )}
          <Button size="xs" variant="ghost" onClick={() => useStore.getState().quoteToChat(quoteResult({ name: connName, sql: r.sql, error: r.error, ...(withRows ? { columns: r.columns, rows: r.rows } : {}) }))}>채팅에 묻기</Button>
        </>
      )}
      {r.loading ? <span>가져오는 중…</span> : r.more && <Button size="xs" variant="outline" disabled={busy} onClick={() => useDb.getState().fetchAll(tabId)}>전부 가져오기</Button>}
      {r.columns && (
        <Button
          size="xs"
          variant="ghost"
          disabled={!!r.loading}
          onClick={() => void navigator.clipboard.writeText(csv()).then(() => setCopied(`${count(r.rows.length)}행을 복사했습니다`), () => setCopied("복사하지 못했습니다"))}
        >
          <Copy />{copied || (r.more ? `받은 ${count(r.rows.length)}행만 CSV 복사` : "CSV 복사")}
        </Button>
      )}
    </div>
  );
}
