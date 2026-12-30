// 채팅의 AI가 보낸 SQL을 실행해도 되는지 본다. 읽기 전용 세션만으로는 파일 쓰기(INTO OUTFILE, COPY TO)나
// 서버를 건드리는 함수가 막히지 않는다. 헷갈리면 거절한다. 세션은 이것과 상관없이 읽기 전용으로 연다.
import { type DbKind, isRead, maskSql, splitSql, unlocksReadOnly } from "../../shared/sql";

const WORD = /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/g;
const WRITE_WORDS = new Set(["INTO", "INSERT", "UPDATE", "DELETE", "MERGE", "CREATE", "COPY", "CALL", "EXECUTE"]);
const DENIED_FUNCTIONS = /^(set_config|dblink\w*|lo_\w*|(query|table|cursor|schema|database)_to_xml\w*|ts_stat|ts_rewrite|crosstab\w*|connectby|pgr_\w*|nextval|setval|load_file|get_lock|release_\w*lock\w*|sleep|benchmark|\w*_pos_wait|wait_\w*gtid\w*|sys_exec|sys_eval|inet_server_\w+)$/;
const ALLOWED_PG = /^pg_(size_pretty|typeof|\w*_size|get_\w*def)$/;

const SHOW = {
  mysql: /^SHOW (FULL )?(TABLES|COLUMNS|FIELDS|INDEX|INDEXES|KEYS|DATABASES|SCHEMAS|TABLE STATUS|CREATE (TABLE|VIEW|DATABASE|SCHEMA))\b/,
  postgres: /^SHOW (SERVER_VERSION|TIMEZONE|SEARCH_PATH)$/,
};

/** 거절하는 이유. 실행해도 되면 null. */
export function refuseRead(sql: string, kind: DbKind): string | null {
  // MySQL은 주석처럼 생긴 것 안의 글도 실행한다.
  if (kind === "mysql" && /\/\*M?!/i.test(sql)) return "실행 주석(/*! … */)은 쓸 수 없습니다";
  // NO_BACKSLASH_ESCAPES 같은 설정에 따라 문자열이 끝나는 자리가 달라진다.
  if (kind === "mysql" && /\\['"`]/.test(sql)) return "역슬래시로 따옴표를 피하는 글은 쓸 수 없습니다. 따옴표를 두 번 적어 주세요";
  if (splitSql(sql, kind).length !== 1) return "한 번에 한 문장만 실행합니다";
  if (!isRead(sql, kind) || unlocksReadOnly(sql, kind)) return "읽기 문장만 실행합니다";
  const masked = maskSql(sql, kind);
  const words = (masked.match(WORD) ?? []).map((w) => w.toUpperCase());
  const show = words[0] === "SHOW";
  if (show) {
    if (!SHOW[kind].test(words.join(" "))) return "이 SHOW 문장은 실행하지 않습니다";
  }
  // SHOW CREATE TABLE의 CREATE는 만들지 않는다.
  const written = words.find((w, i) => WRITE_WORDS.has(w) && !(show && w === "CREATE" && i <= 2));
  if (written) return `${written}이(가) 든 문장은 실행하지 않습니다`;
  if (/\bFOR\s+((NO\s+)?KEY\s+)?SHARE\b|\bLOCK\s+IN\s+SHARE\s+MODE\b/i.test(masked)) return "행을 잠그는 문장은 실행하지 않습니다";
  if (words[0] === "EXPLAIN" && words.includes("FOR")) return "다른 연결을 보는 EXPLAIN은 실행하지 않습니다";
  // 따옴표로 감싼 이름은 가려져 무슨 함수인지 알 수 없다.
  if (/"\s*\(/.test(masked)) return "따옴표로 감싼 함수 이름은 쓸 수 없습니다";
  for (const [, name] of masked.matchAll(/([A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*)\s*\(/g)) {
    const fn = name!.toLowerCase();
    if (DENIED_FUNCTIONS.test(fn) || (fn.startsWith("pg_") && !ALLOWED_PG.test(fn))) return `${fn} 함수는 실행하지 않습니다`;
  }
  return null;
}
