// AI에게 알려 줄 DB 구조: 스키마·테이블·칸 이름, 칸 형식, 기본 키. 한 접속(읽기 전용)에서 한 번에 읽는다. 행은 읽지 않는다.
import type { DbConfig } from "../../shared/protocol";
import { openDb, SQL } from "./catalog";
import type { OpenDb } from "./driver";

export const SCHEMA_MAX_CHARS = 60_000;
/** 칸 쿼리가 받는 행 수의 상한. 언급한 테이블의 칸이 먼저 온다. */
const MAX_COLUMN_ROWS = 20_000;

export interface SchemaTable {
  schema: string;
  name: string;
  view?: true;
  columns: { name: string; type: string; pk?: true }[];
}
export interface Schema {
  tables: SchemaTable[];
  /** 언급된 테이블(schema.name). */
  mentioned: Set<string>;
  /** 칸을 다 받지 못했다. */
  cut?: true;
}

/** text에 name이 낱말로 나오는가. 따옴표·백틱·점으로 둘러싼 것도 낱말이다. */
export const mentions = (text: string, name: string): boolean =>
  new RegExp(`(?<![\\p{L}\\p{N}_$])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_$])`, "iu").test(text);

const marks = (kind: DbConfig["kind"], count: number, from = 1) => Array.from({ length: count }, (_, i) => (kind === "mysql" ? "?" : `$${from + i}`)).join(", ");

const BULK = {
  mysql: {
    tables: (s: string) => `/* gaon:tables */ SELECT table_schema, table_name, CASE WHEN table_type LIKE '%VIEW%' THEN '1' ELSE '' END FROM information_schema.tables WHERE table_schema IN (${s}) ORDER BY table_schema, table_name`,
    columns: (s: string, t: string) =>
      `/* gaon:columns */ SELECT table_schema, table_name, column_name, column_type, CASE WHEN column_key = 'PRI' THEN '1' ELSE '' END FROM information_schema.columns WHERE table_schema IN (${s}) ORDER BY ${t ? `CASE WHEN table_name IN (${t}) THEN 0 ELSE 1 END, ` : ""}table_schema, table_name, ordinal_position`,
  },
  postgres: {
    tables: (s: string) =>
      `/* gaon:tables */ SELECT n.nspname, c.relname, CASE WHEN c.relkind IN ('v', 'm') THEN '1' ELSE '' END FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN (${s}) AND c.relkind IN ('r', 'p', 'v', 'm', 'f') ORDER BY n.nspname, c.relname`,
    columns: (s: string, t: string) =>
      `/* gaon:columns */ SELECT n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod), CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey)) THEN '1' ELSE '' END FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN (${s}) AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND a.attnum > 0 AND NOT a.attisdropped ORDER BY ${t ? `CASE WHEN c.relname IN (${t}) THEN 0 ELSE 1 END, ` : ""}n.nspname, c.relname, a.attnum`,
  },
};

/** 기본 스키마(MySQL은 접속의 데이터베이스, PostgreSQL은 public)와 text에 이름이 나온 스키마를 읽는다. */
export async function readSchema(config: DbConfig, password: string, at: { text: string }, open: OpenDb = openDb): Promise<Schema> {
  const s = await open({ ...config, readOnly: true }, password);
  try {
    const all = (await s.execute(SQL[config.kind].schemas, Infinity)).rows.map(([name]) => name!);
    const base = config.kind === "mysql" ? config.database : "public";
    const schemas = all.filter((n) => n === base || mentions(at.text, n));
    if (!schemas.length) throw new Error("읽을 스키마가 없습니다. 요청에 데이터베이스(스키마) 이름을 적어 주세요");
    const found = (await s.execute(BULK[config.kind].tables(marks(config.kind, schemas.length)), Infinity, schemas)).rows;
    const tables: SchemaTable[] = found.map(([schema, name, view]) => ({ schema: schema!, name: name!, ...(view ? { view: true as const } : {}), columns: [] }));
    const byKey = new Map(tables.map((t) => [`${t.schema}.${t.name}`, t]));
    const named = tables.filter((t) => mentions(at.text, t.name));
    const names = [...new Set(named.map((t) => t.name))].slice(0, 100);
    const got = await s.execute(
      BULK[config.kind].columns(marks(config.kind, schemas.length), names.length ? marks(config.kind, names.length, schemas.length + 1) : ""),
      MAX_COLUMN_ROWS,
      [...schemas, ...names],
    );
    for (const [schema, table, name, type, pk] of got.rows) byKey.get(`${schema}.${table}`)?.columns.push({ name: name!, type: type!, ...(pk ? { pk: true as const } : {}) });
    return { tables, mentioned: new Set(named.map((t) => `${t.schema}.${t.name}`)), ...(got.more ? { cut: true as const } : {}) };
  } finally {
    s.close();
  }
}

const label = (t: SchemaTable) => `${t.schema}.${t.name}${t.view ? " [뷰]" : ""}`;
export const tableLine = (t: SchemaTable): string => `${label(t)} (${t.columns.map((c) => `${c.name} ${c.type}${c.pk ? " PK" : ""}`).join(", ")})`;

/** max자까지의 글. 넘치면 테이블 이름 전부를 먼저, 언급된 테이블의 칸, 나머지 칸 순서로 담고 partial. */
export function renderSchema(schema: Schema, max = SCHEMA_MAX_CHARS): { text: string; partial: boolean } {
  const full = schema.tables.map(tableLine).join("\n");
  if (full.length <= max) return { text: full, partial: !!schema.cut };
  const head = `테이블 전체: ${schema.tables.map(label).join(", ")}`.slice(0, max);
  const out = [head];
  let used = head.length;
  const first = (t: SchemaTable) => (schema.mentioned.has(`${t.schema}.${t.name}`) ? 0 : 1);
  for (const t of [...schema.tables].sort((a, b) => first(a) - first(b))) {
    const line = tableLine(t);
    if (!t.columns.length || used + line.length + 1 > max) continue;
    out.push(line);
    used += line.length + 1;
  }
  return { text: out.join("\n"), partial: true };
}
