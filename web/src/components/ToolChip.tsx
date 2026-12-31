import { Check, ChevronRight, LoaderCircle, X } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { openInDbTab } from "../db/toChat";
import { type ChatMessage, activeWorkspaceView, chatKey, useStore } from "../store";
import { diffExtras, lineDiff, toolDiff, toolLabel, chipSummary, workspacePath, type ToolDiff } from "../tools";

/** 워크스페이스(worktree 채팅이면 그 worktree) 안의 파일이면 눌러서 편집 탭으로 연다. */
function DiffPath({ path }: { path: string }) {
  const w = useStore(activeWorkspaceView);
  const wt = useStore((s) => (w ? s.chats[chatKey(w.id, w.activeChat)]?.worktree : undefined));
  const openFile = useStore((s) => s.openFile);
  // 상대 경로는 채팅이 일하는 곳 기준이다.
  const rel = !w || w.chat ? null : wt?.cwd ? workspacePath(path, wt.cwd) : workspacePath(path, w.dir);
  const worktree = wt?.cwd && rel !== null ? wt.name : undefined;
  if (!rel) return <div className="diff-path">{path}</div>;
  return (
    <button type="button" className="diff-path diff-path-link" title={`${rel} 열기`} onClick={() => openFile(rel, worktree)}>
      {path}
    </button>
  );
}

/** 파일 변경 미리보기. 권한 카드와 도구 칩이 같이 쓴다. */
export function Diff({ diff }: { diff: ToolDiff }) {
  return (
    <div className="diff">
      <DiffPath path={diff.path} />
      {diff.hunks.map((h, i) => (
        <pre key={i} className="diff-hunk">
          {lineDiff(h.before, h.after).map((l, j) => (
            <div key={j} className={l.op === "+" ? "add" : l.op === "-" ? "del" : undefined}>
              {l.op} {l.text}
            </div>
          ))}
        </pre>
      ))}
    </div>
  );
}

/** 도구 입력 본문: 파일 변경이면 Diff(+ Diff에 안 담긴 입력), 아니면 JSON. 입력을 숨기지 않는다. */
export function ToolInput({ name, input }: { name: string; input: unknown }) {
  const diff = toolDiff(name, input);
  if (!diff) return <pre className="tool-input">{JSON.stringify(input, null, 2)}</pre>;
  const extras = diffExtras(name, input);
  return (
    <>
      <Diff diff={diff} />
      {extras && <pre className="tool-input">{JSON.stringify(extras, null, 2)}</pre>}
    </>
  );
}

/** 도구 상태 아이콘: 끝남 ✓, 실패 ✕, 실행 중은 도는 원. 색과 모양을 같이 쓴다. */
function ToolStatus({ status }: { status: NonNullable<ChatMessage["status"]> }) {
  const Icon = status === "running" ? LoaderCircle : status === "failed" ? X : Check;
  return <Icon className={`tool-icon ${status}`} aria-label={status === "running" ? "실행 중" : status === "failed" ? "실패" : "끝남"} />;
}

const DB_LABEL: Record<string, string> = { list_connections: "DB 접속 목록", describe: "DB 구조 보기", query: "DB 조회", suggest_sql: "SQL 제안" };

/** DB 도구 줄: 접속 이름·행 수·시간, SQL 보기, DB 탭에서 열기(실행하지 않는다). */
function DbChip({ m }: { m: ChatMessage }) {
  const workspaceId = useStore((s) => s.activeWorkspace);
  const tool = toolLabel(m.text);
  const sql = (m.input as { sql?: unknown } | undefined)?.sql;
  const info = [m.db?.name, m.db?.rows === undefined ? undefined : `${m.db.rows}행${m.db.cut ? "(일부)" : ""}`, m.db?.ms === undefined ? undefined : m.db.ms < 1000 ? `${m.db.ms}ms` : `${(m.db.ms / 1000).toFixed(1)}초`].filter(Boolean).join(" · ");
  return (
    <div className="msg tool db-chip">
      <ToolStatus status={m.status ?? "done"} />
      <span className="tool-name">{DB_LABEL[tool] ?? tool}</span>
      <span className="tool-summary">{info}</span>
      {typeof sql === "string" && (
        <>
          {m.db && workspaceId && (
            <button type="button" className="db-chip-open" onClick={() => openInDbTab(workspaceId, m.db!.connId, sql)}>DB 탭에서 열기</button>
          )}
          <details>
            <summary>SQL 보기<ChevronRight className="tool-chev" aria-hidden /></summary>
            <pre className="tool-input">{sql}</pre>
          </details>
        </>
      )}
    </div>
  );
}

/** 결과를 물을 곳. goalId·run은 이어달리기 단계 대화. 주지 않으면 결과를 보이지 않는다. */
export const ToolScope = createContext<{ workspaceId: string; chatId: string; goalId?: string; run?: number } | null>(null);

/** 펼친 도구 줄의 결과. 펼쳤을 때만 서버에 묻는다(목록에는 싣지 않는다). */
function ToolResult({ m }: { m: ChatMessage }) {
  const scope = useContext(ToolScope);
  const askTool = useStore((s) => s.askTool);
  const connected = useStore((s) => s.connected);
  const running = m.status === "running";
  const asked = !!m.result;
  useEffect(() => {
    if (scope && m.toolId && connected && !running && !asked) askTool(scope, m.toolId);
  }, [scope, m.toolId, connected, running, asked, askTool]);
  const r = m.result;
  const note = running ? "끝나면 결과가 보입니다" : !r ? "결과를 읽는 중…" : r.missing ? "기록이 남아 있지 않습니다" : r.hidden ? "팩·DB 도구의 결과는 숨깁니다" : !r.output ? "결과 없음" : null;
  if (note) return <p className="tool-note">{note}</p>;
  return <pre className={`tool-input tool-output ${m.status === "failed" ? "failed" : ""}`} aria-label="결과">{r!.output}</pre>;
}

/** 채팅 안의 도구 호출 한 줄. 펼치면 입력과 결과를 본다. */
export function ToolChip({ m }: { m: ChatMessage }) {
  const scope = useContext(ToolScope);
  const [open, setOpen] = useState(false);
  if (m.text.startsWith("mcp__gaon_db__")) return <DbChip m={m} />;
  const askable = !!scope && !!m.toolId;
  const expandable = askable || m.input !== undefined;
  const head = (
    <>
      <ToolStatus status={m.status ?? "done"} />
      <span className="tool-name">{toolLabel(m.text)}</span>
      <span className="tool-summary">{chipSummary(m.text, m.input)}</span>
      {expandable && <ChevronRight className="tool-chev" aria-hidden />}
      {m.sub && (
        <div className="tool-sub">
          ↳ 도구 {m.sub.count}개 · {toolLabel(m.sub.last.name)} {chipSummary(m.sub.last.name, m.sub.last.input)}
        </div>
      )}
    </>
  );
  if (!expandable) return <div className="msg tool">{head}</div>;
  return (
    <details className="msg tool" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{head}</summary>
      {m.input !== undefined && <ToolInput name={m.text} input={m.input} />}
      {open && askable && <ToolResult m={m} />}
    </details>
  );
}
