// DB 탭과 채팅 사이: 결과를 입력창에 넣을 글로 만들고, 채팅의 SQL을 새 DB 탭에 채운다. 어느 쪽도 실행하거나 보내지 않는다.
import type { DbCell } from "../../../shared/protocol";
import { toCsv } from "../csv";
import { usePanes } from "../panes/store";
import { fence } from "../quote";
import { useDb } from "./store";

export const MAX_QUOTED_ROWS = 50;

const block = (text: string, lang = "") => `${fence(text)}${lang}\n${text}\n${fence(text)}`;

/** rows는 사용자가 고를 때만 준다. 50행까지만 넣는다. */
export function quoteResult(q: { name: string; sql: string; error?: string; columns?: string[] | null; rows?: DbCell[][] }): string {
  const parts = [`DB \`${q.name}\`에서 실행한 SQL`, block(q.sql, "sql")];
  if (q.error) parts.push("오류", block(q.error));
  if (q.columns && q.rows) {
    const rows = q.rows.slice(0, MAX_QUOTED_ROWS);
    const cut = q.rows.length > rows.length ? `, 처음 ${rows.length}행` : "";
    parts.push(`결과 (${rows.length}행${cut})`, block(toCsv(q.columns, rows).replaceAll("\r\n", "\n").trimEnd(), "csv"));
  }
  return parts.join("\n");
}

/** 지금 칸에 새 DB 탭을 열어 접속과 SQL을 채운다. */
export function openInDbTab(workspaceId: string, connId: string, sql: string): void {
  const layout = usePanes.getState().layouts[workspaceId];
  if (!layout) return;
  const dbId = `db-${crypto.randomUUID()}`;
  useDb.getState().seed(dbId, connId, sql);
  usePanes.getState().openDb(workspaceId, layout.focused, dbId);
}
