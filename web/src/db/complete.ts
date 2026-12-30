// SQL 편집기의 자동완성: 키워드에 더해 지금 접속의 테이블·칸 이름. 목록은 왼쪽 목록과 같은 것을 쓰고, 없으면 그때 읽는다.
import { autocompletion, CompletionContext, type CompletionResult, startCompletion } from "@codemirror/autocomplete";
import { keywordCompletionSource, MySQL, PostgreSQL, type SQLNamespace, schemaCompletionSource, sql } from "@codemirror/lang-sql";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { DbConnection, DbTreeItem } from "../../../shared/protocol";
import { treeKey, useDb } from "./store";

/** 바로 뒤에 테이블 이름이 오는 자리. */
const TABLE_SLOT = /\b(from|join|into|update|table|describe|truncate)\s+$/i;
/** 목록을 읽는 것을 기다리는 시간. 넘으면 있는 것만 보인다. */
const WAIT_MS = 3000;

/** 목록의 한 마디를 준다. 아직 없으면 읽어 올 때까지 기다린다. 접속에 실패했던 마디는 다시 읽지 않는다. */
function items(connId: string, schema?: string, table?: string): Promise<DbTreeItem[]> {
  const key = treeKey(connId, schema, table);
  const now = useDb.getState().tree[key];
  if (now?.items || now?.error) return Promise.resolve(now.items ?? []);
  if (!now?.loading) useDb.getState().loadTree(connId, schema, table);
  if (!useDb.getState().tree[key]?.loading) return Promise.resolve([]);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      stop();
      resolve(useDb.getState().tree[key]?.items ?? []);
    };
    const stop = useDb.subscribe((s) => !s.tree[key]?.loading && done());
    const timer = setTimeout(done, WAIT_MS);
  });
}

export function sqlCompletion(conn: DbConnection) {
  const dialect = conn.kind === "postgres" ? PostgreSQL : MySQL;
  const keywords = keywordCompletionSource(dialect, true);

  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const before = context.state.sliceDoc(Math.max(0, context.pos - 200), context.pos);
    const word = context.matchBefore(/[\w$\u0080-\uffff."`]*/)!;
    const head = context.state.sliceDoc(Math.max(0, word.from - 200), word.from);
    const tableSlot = TABLE_SLOT.test(head);
    if (!context.explicit && word.from === word.to && !tableSlot && !before.endsWith(".")) return null;

    const schemas = (await items(conn.id)).map((i) => i.name);
    const home = conn.kind === "postgres" ? "public" : conn.database;
    const text = context.state.doc.toString().toLowerCase();
    const used = (name: string) => text.includes(name.toLowerCase());
    const namespace: Record<string, Record<string, string[]>> = {};
    for (const schema of schemas) {
      if (schema !== home && !used(schema)) continue;
      const tables: Record<string, string[]> = {};
      for (const { name } of await items(conn.id, schema)) {
        // 칸은 SQL에 적힌 테이블 것만 읽는다.
        tables[name] = used(name) ? (await items(conn.id, schema, name)).map((c) => c.name) : [];
      }
      namespace[schema] = tables;
    }
    for (const schema of schemas) namespace[schema] ??= {};

    // lang-sql은 글자를 치기 전에는 직접 부른 것(explicit)에만 답한다.
    const asked = tableSlot ? new CompletionContext(context.state, context.pos, true, context.view) : context;
    const names = await schemaCompletionSource({ dialect, schema: namespace as SQLNamespace, ...(home ? { defaultSchema: home } : {}) })(asked);
    // 테이블 자리에서는 키워드를 섞지 않는다.
    if (tableSlot || before.endsWith(".")) return names;
    const words = await keywords(context);
    if (!names || !words) return names ?? words;
    return { from: names.from, options: [...names.options.map((o) => ({ ...o, boost: 1 })), ...words.options] };
  };
}

/** 편집기에 끼우는 SQL 언어: 구문 강조, 자동완성, "FROM " 뒤에는 저절로 목록을 연다. */
export function sqlLanguage(conn: DbConnection | undefined): Extension {
  const dialect = conn?.kind === "postgres" ? PostgreSQL : MySQL;
  if (!conn) return sql({ dialect });
  return [
    sql({ dialect }),
    autocompletion({ override: [sqlCompletion(conn)] }),
    EditorView.updateListener.of((u) => {
      if (!u.docChanged || !u.transactions.some((t) => t.isUserEvent("input.type"))) return;
      const at = u.state.selection.main.head;
      // 화면을 갱신하는 도중에는 열 수 없다.
      if (TABLE_SLOT.test(u.state.sliceDoc(Math.max(0, at - 20), at))) setTimeout(() => startCompletion(u.view));
    }),
  ];
}
