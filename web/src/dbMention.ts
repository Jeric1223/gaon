// 입력칸의 #테이블. 고르면 "#접속.테이블" 글자로 들어가고, 서버가 보낼 때 그 테이블의 구조를 AI에게 함께 준다.
import type { DbConnection } from "../../shared/protocol";
import type { Mention } from "./mention";
import { treeKey, type TreeNode } from "./db/store";

/** 커서 바로 앞이 (맨 앞이나 공백 뒤의) #단어면 그 위치와 검색어. "# 제목"과 /goal의 "#12"는 아니다. */
export function hashQuery(text: string, caret: number): Mention | null {
  if (/^\s*\/goal(\s|$)/.test(text)) return null;
  const m = /(^|\s)#([^\s#]*)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[2]!.length - 1, query: m[2]! } : null;
}

export interface HashItem {
  /** # 뒤에 들어갈 글. 점으로 끝나면 더 골라야 하는 접속·스키마다. */
  label: string;
  kind: "접속" | "스키마" | "테이블" | "뷰";
}

export interface HashSource {
  connections: DbConnection[];
  tree: Record<string, TreeNode>;
}

const baseOf = (c: DbConnection) => (c.kind === "mysql" ? c.database : "public");

/** 목록에 필요한데 아직 받지 않은 구조. */
export function hashNeeds(query: string, { connections, tree }: HashSource): { connId: string; schema?: string }[] {
  return connections.flatMap((c) => {
    const schemas = tree[treeKey(c.id)]?.items?.map((x) => x.name) ?? [];
    const want = [baseOf(c), ...schemas.filter((s) => query.startsWith(`${c.name}.${s}.`))];
    return [{ connId: c.id }, ...[...new Set(want)].filter(Boolean).map((schema) => ({ connId: c.id, schema }))].filter((n) => !tree[treeKey(n.connId, "schema" in n ? n.schema : undefined)]?.items);
  });
}

/** 검색어에 맞는 접속·테이블. 앞에서부터 맞는 것이 먼저다. */
export function hashItems(query: string, { connections, tree }: HashSource, max = 8): HashItem[] {
  const q = query.toLowerCase();
  const items: (HashItem & { short: string })[] = [];
  for (const c of connections) {
    const base = baseOf(c);
    const inside = query.startsWith(`${c.name}.`);
    // 공백 든 이름은 넣은 뒤 목록이 이어지지 않으므로 접속 줄을 두지 않는다.
    if (!inside && !/\s/.test(c.name)) items.push({ label: `${c.name}.`, kind: "접속", short: c.name });
    for (const { name: schema } of tree[treeKey(c.id)]?.items ?? []) {
      const opened = query.startsWith(`${c.name}.${schema}.`);
      if (inside && !opened && schema !== base) items.push({ label: `${c.name}.${schema}.`, kind: "스키마", short: schema });
      if (schema !== base && !opened) continue;
      for (const t of tree[treeKey(c.id, schema)]?.items ?? []) {
        items.push({ label: schema === base ? `${c.name}.${t.name}` : `${c.name}.${schema}.${t.name}`, kind: t.view ? "뷰" : "테이블", short: t.name });
      }
    }
  }
  const rank = (i: (typeof items)[number]) => (i.label.toLowerCase().startsWith(q) || i.short.toLowerCase().startsWith(q) ? 0 : 1);
  return items
    .filter((i) => i.label.toLowerCase().includes(q) && i.label !== query)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, max)
    .map(({ label, kind }) => ({ label, kind }));
}

/** #검색어를 고른 것으로 바꾼다. 접속·스키마는 이어서 고르도록 공백을 넣지 않는다. */
export function insertHash(text: string, at: Mention, label: string): { text: string; caret: number } {
  const rest = text.slice(at.start + 1 + at.query.length);
  const head = `${text.slice(0, at.start)}#${label}`;
  if (label.endsWith(".")) return { text: head + rest, caret: head.length };
  return /^\s/.test(rest) ? { text: head + rest, caret: head.length + 1 } : { text: `${head} ${rest}`, caret: head.length + 1 };
}
