// SQL 글을 가볍게 읽는다: 문장 나누기, 위험한 쿼리·읽기 쿼리 판별. 화면(⌘Enter, 확인 창)과 서버(검증)가 같이 쓴다.
// 문법을 해석하지 않는다. 문자열·주석·따옴표 이름을 가린 글에서 낱말만 본다.

/** mysql은 MariaDB도 뜻한다. */
export type DbKind = "mysql" | "postgres";

const MASK = '"';
const blank = (s: string) => s.replace(/[^\n]/g, " ");

/**
 * 길이를 그대로 두고 주석은 빈칸으로, 문자열·따옴표 이름·달러 인용은 "로 덮는다.
 * MySQL의 실행 주석(느낌표로 시작하는 것)은 실제로 실행되므로 안의 글을 남긴다.
 */
export function maskSql(sql: string, kind: DbKind): string {
  const my = kind === "mysql";
  let out = "";
  let i = 0;
  let exec = false;
  const take = (end: number, fill: (s: string) => string) => {
    out += fill(sql.slice(i, end));
    i = end;
  };
  const quote = (s: string) => MASK.repeat(s.length);
  /** 닫는 따옴표 다음 자리. 겹친 따옴표('')는 글자 하나다. */
  const closing = (q: string, from: number, escapes: boolean): number => {
    for (let j = from; j < sql.length; j++) {
      if (escapes && sql[j] === "\\") j++;
      else if (sql[j] === q) {
        if (sql[j + 1] !== q) return j + 1;
        j++;
      }
    }
    return sql.length;
  };
  while (i < sql.length) {
    const c = sql[i]!;
    const two = sql.slice(i, i + 2);
    if (exec && two === "*/") {
      exec = false;
      take(i + 2, blank);
    } else if ((two === "--" && (!my || /^[\s\x00-\x1f]?$/.test(sql[i + 2] ?? ""))) || (my && c === "#")) {
      const nl = sql.indexOf("\n", i);
      take(nl === -1 ? sql.length : nl, blank);
    } else if (two === "/*") {
      const code = my && /^\/\*M?!\d*/.exec(sql.slice(i, i + 12));
      if (code) {
        exec = true;
        take(i + code[0].length, blank);
        continue;
      }
      // PostgreSQL의 주석은 겹칠 수 있다.
      let depth = 1;
      let j = i + 2;
      while (j < sql.length && depth > 0) {
        const t = sql.slice(j, j + 2);
        if (t === "*/") depth--, (j += 2);
        else if (!my && t === "/*") depth++, (j += 2);
        else j++;
      }
      take(j, blank);
    } else if (c === "'") {
      // PostgreSQL은 E'…'에서만 역슬래시로 따옴표를 피한다.
      const escapes = my || (/[eE]/.test(sql[i - 1] ?? "") && !/[\w$]/.test(sql[i - 2] ?? ""));
      take(closing(c, i + 1, escapes), quote);
    } else if (c === '"' || (my && c === "`")) {
      take(closing(c, i + 1, my && c === '"'), quote);
    } else if (!my && c === "$" && !/[\w$]/.test(sql[i - 1] ?? "")) {
      const tag = /^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/.exec(sql.slice(i))?.[0];
      if (!tag) take(i + 1, (s) => s);
      else {
        const end = sql.indexOf(tag, i + tag.length);
        take(end === -1 ? sql.length : end + tag.length, quote);
      }
    } else take(i + 1, (s) => s);
  }
  return out;
}

const WORDS = /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*|[(),;]/g;
const words = (sql: string, kind: DbKind) => (maskSql(sql, kind).match(WORDS) ?? []).map((w) => w.toUpperCase());

export interface Statement {
  /** 앞의 주석은 넣고 앞뒤 빈칸과 세미콜론은 뺀 자리. */
  from: number;
  to: number;
  text: string;
  /** 세미콜론 다음 자리(없으면 글의 끝). */
  end: number;
}

const ROUTINES = new Set(["PROCEDURE", "FUNCTION", "TRIGGER", "EVENT"]);
/** END 뒤에 오면 BEGIN·CASE가 아니라 그 블록을 닫는 것. */
const INNER_END = new Set(["IF", "LOOP", "WHILE", "REPEAT", "FOR"]);

/** 세미콜론으로 나눈다. 저장 프로시저·트리거의 BEGIN … END 안에서는 나누지 않는다. */
export function splitSql(sql: string, kind: DbKind): Statement[] {
  const masked = maskSql(sql, kind);
  const out: Statement[] = [];
  let start = 0;
  let head: string[] = [];
  let depth = 0;
  const push = (to: number, end: number) => {
    if (/[^\s;]/.test(masked.slice(start, to))) {
      const raw = sql.slice(start, to);
      const from = start + raw.length - raw.trimStart().length;
      const text = raw.trim();
      out.push({ from, to: from + text.length, text, end });
    }
    start = end;
    head = [];
    depth = 0;
  };
  const tokens = [...masked.matchAll(WORDS)];
  for (let i = 0; i < tokens.length; i++) {
    const w = tokens[i]![0].toUpperCase();
    if (w === ";") {
      if (depth === 0) push(tokens[i]!.index, tokens[i]!.index + 1);
      continue;
    }
    if (head.length < 12) head.push(w);
    if (head[0] !== "CREATE" || !head.some((h) => ROUTINES.has(h))) continue;
    if (w === "BEGIN" || w === "CASE") depth++;
    else if (w === "END" && depth > 0) {
      const next = tokens[i + 1]?.[0].toUpperCase() ?? "";
      if (INNER_END.has(next)) i++;
      else {
        depth--;
        // END CASE의 CASE는 새로 여는 것이 아니다.
        if (next === "CASE") i++;
      }
    }
  }
  push(sql.length, sql.length);
  return out;
}

/** 커서가 있는 문장. 문장 뒤 같은 줄이면 그 문장, 빈 곳이면 다음 문장, 뒤에 없으면 마지막 문장. */
export function statementAt(sql: string, pos: number, kind: DbKind): Statement | undefined {
  const list = splitSql(sql, kind);
  const i = list.findIndex((s) => pos <= s.end);
  if (i === -1) return list.at(-1);
  const prev = list[i - 1];
  return prev && pos < list[i]!.from && !sql.slice(prev.end, pos).includes("\n") ? prev : list[i];
}

export type Danger = "drop" | "truncate" | "update" | "delete";

/** 이 낱말 바로 뒤의 UPDATE·DELETE는 문장의 시작이다(FOR UPDATE, ON DELETE 등은 아니다). */
const OPENERS = new Set([undefined, "(", ")", "EXPLAIN", "ANALYZE", "VERBOSE"]);
/** ALTER … DROP 뒤에 오면 데이터를 지우지 않는 것. */
const HARMLESS_DROP = new Set(["NOT", "DEFAULT", "EXPRESSION", "IDENTITY"]);

/** 실행 전에 물어야 할 문장인가. WHERE 없는 UPDATE·DELETE(CTE 안 포함)와 DROP·TRUNCATE. */
export function dangerOf(sql: string, kind: DbKind): Danger | null {
  const t = words(sql, kind);
  const first = t[0];
  if (first === "DROP") return "drop";
  if (first === "TRUNCATE") return "truncate";
  if (first === "ALTER") {
    if (t.some((w, i) => w === "DROP" && !HARMLESS_DROP.has(t[i + 1] ?? ""))) return "drop";
    return t.includes("TRUNCATE") ? "truncate" : null;
  }
  // 그냥 EXPLAIN은 실행하지 않는다. EXPLAIN ANALYZE는 실행한다.
  if ((first === "EXPLAIN" || first === "DESC" || first === "DESCRIBE") && !t.includes("ANALYZE")) return null;
  for (let i = 0; i < t.length; i++) {
    const w = t[i];
    if ((w !== "UPDATE" && w !== "DELETE") || !OPENERS.has(t[i - 1])) continue;
    let depth = 0;
    let where = false;
    // 하위 쿼리의 WHERE는 이 문장의 조건이 아니다.
    for (let j = i + 1; j < t.length && depth >= 0 && !where; j++) {
      if (t[j] === "(") depth++;
      else if (t[j] === ")") depth--;
      else if (depth === 0 && t[j] === "WHERE") where = true;
    }
    if (!where) return w === "UPDATE" ? "update" : "delete";
  }
  return null;
}

const READS = new Set(["SELECT", "SHOW", "DESC", "DESCRIBE", "EXPLAIN", "TABLE", "VALUES", "WITH"]);
const WRITES = new Set(["INSERT", "UPDATE", "DELETE", "MERGE", "REPLACE", "INTO", "CREATE"]);

/** 결과를 읽다 말고 멈춰 두어도 되는 문장인가. 헷갈리면 아니라고 한다(쓰기는 끝까지 실행해야 한다). */
export function isRead(sql: string, kind: DbKind): boolean {
  const t = words(sql, kind).filter((w) => w !== "(");
  if (!READS.has(t[0] ?? "")) return false;
  return (t[0] !== "WITH" && t[0] !== "EXPLAIN") || !t.some((w) => WRITES.has(w));
}

/** 읽기 전용 접속에서 그 설정을 푸는 문장인가. DB는 READ WRITE 트랜잭션을 새로 여는 것을 막지 않는다. */
export function unlocksReadOnly(sql: string, kind: DbKind): boolean {
  const t = words(sql, kind);
  if (t.some((w, i) => w === "READ" && t[i + 1] === "WRITE")) return true;
  // 이름이나 DO 블록은 가려지므로 원래 글을 본다.
  return !isRead(sql, kind) && /read_only|read\s+write/i.test(sql);
}
