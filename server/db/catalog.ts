// 접속 열기, 연결 테스트, 스키마·테이블·컬럼 목록. 목록은 쿼리가 도는 중에도 볼 수 있게 따로 짧게 접속해 읽는다.
import type { DbConfig, DbTreeItem } from "../../shared/protocol";
import type { DbSession, OpenDb } from "./driver";
import { openMysql } from "./mysql";
import { openPostgres } from "./postgres";

export const openDb: OpenDb = (config, password) => (config.kind === "mysql" ? openMysql : openPostgres)(config, password);

async function once<T>(open: OpenDb, config: DbConfig, password: string, use: (s: DbSession) => Promise<T>): Promise<T> {
  const s = await open(config, password);
  try {
    return await use(s);
  } finally {
    s.close();
  }
}

/** 붙어 보고 서버 버전을 돌려준다. */
export const testDb = (config: DbConfig, password: string, open: OpenDb = openDb): Promise<string> =>
  once(open, config, password, async (s) => (await s.execute("SELECT version()", 1)).rows[0]?.[0] ?? "");

export const SQL = {
  mysql: {
    schemas: "SELECT schema_name FROM information_schema.schemata WHERE schema_name NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys') ORDER BY schema_name",
    tables: "SELECT table_name, CASE WHEN table_type LIKE '%VIEW%' THEN '1' ELSE '' END FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name",
    columns: "SELECT column_name, column_type, CASE WHEN is_nullable = 'YES' THEN '1' ELSE '' END, CASE WHEN column_key = 'PRI' THEN '1' ELSE '' END FROM information_schema.columns WHERE table_schema = ? AND table_name = ? ORDER BY ordinal_position",
  },
  postgres: {
    schemas: "SELECT nspname FROM pg_catalog.pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' AND has_schema_privilege(oid, 'USAGE') ORDER BY nspname",
    tables: "SELECT c.relname, CASE WHEN c.relkind IN ('v', 'm') THEN '1' ELSE '' END FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm', 'f') ORDER BY c.relname",
    columns:
      "SELECT a.attname, format_type(a.atttypid, a.atttypmod), CASE WHEN a.attnotnull THEN '' ELSE '1' END, CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey)) THEN '1' ELSE '' END FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum",
  },
};

/** schema가 없으면 스키마(MySQL은 데이터베이스), table이 없으면 테이블, 둘 다 있으면 컬럼. */
export function readTree(config: DbConfig, password: string, at: { schema?: string; table?: string }, open: OpenDb = openDb): Promise<DbTreeItem[]> {
  const sql = SQL[config.kind];
  return once(open, config, password, async (s) => {
    if (at.schema === undefined) return (await s.execute(sql.schemas, Infinity)).rows.map(([name]) => ({ name: name! }));
    if (at.table === undefined) return (await s.execute(sql.tables, Infinity, [at.schema])).rows.map(([name, view]) => ({ name: name!, ...(view ? { view: true as const } : {}) }));
    const { rows } = await s.execute(sql.columns, Infinity, [at.schema, at.table]);
    return rows.map(([name, type, nullable, pk]) => ({ name: name!, type: type!, ...(nullable ? { nullable: true as const } : {}), ...(pk ? { pk: true as const } : {}) }));
  });
}
