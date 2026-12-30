import { lstatSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** 걸리면 사람에게 묻는 명령. spare가 참이면 비서가 판단해도 된다(규칙의 "늘 허용"에는 쓰지 않는다). */
interface Risk {
  pattern: RegExp;
  why: string;
  spare?: (command: string, cwd: string) => boolean;
}

const RM = /\brm\s+(-\S*[rRf]|--recursive|--force)/;
const FIND_DELETE = /\bfind\b.*\s-delete\b/;
const DELETE = { why: "작업 폴더 밖이거나 어디를 지우는지 확인할 수 없는 삭제", spare: deletesInside };
const GIT = "원격 저장소나 git 기록을 바꾸는 명령";
const CLOUD = "서버나 클라우드를 바꾸는 명령";

/**
 * 비서에게 맡기지 않고 사람에게 물을 요청. 판단을 모델의 말에만 맡기지 않기 위한 최소한의 그물이다.
 * 막을 것만 적은 목록이라 빠지는 경우가 있다(스크립트 안에서 지우는 등).
 */
const COMMANDS: Risk[] = [
  { pattern: RM, ...DELETE },
  { pattern: FIND_DELETE, ...DELETE },
  { pattern: /\bgit\b[^;&|]*\s(push|reset\s+--hard|clean\s+-\S*f|branch\s+(-D|--delete)|tag\s+(-d|--delete)|checkout\s+(--\s+)?\.|restore|stash\s+(drop|clear|pop))/, why: GIT },
  { pattern: /\bgh\s+(repo\s+delete|pr\s+merge|release\s+(create|delete))/, why: GIT },
  { pattern: /\b(sudo|mkfs|shutdown|reboot)\b|\bdd\s+if=/, why: "시스템을 바꾸는 명령" },
  { pattern: /\b(drop\s+(table|database|schema)|truncate\s+table|delete\s+from|insert\s+into|alter\s+table|update\s+\S+\s+set)\b/i, why: "DB를 바꾸는 SQL이 든 명령", spare: sqlOnlyWritten },
  { pattern: /\baws\b.*\b(rm|rb|delete|remove|terminate|create|put|update)[\w-]*\b/, why: CLOUD },
  { pattern: /\bkubectl\s+(delete|apply)\b|\bterraform\s+(apply|destroy)\b/, why: CLOUD },
  { pattern: /\b(curl|wget)\b.*\|\s*(sudo\s+)?(ba|z)?sh\b/, why: "인터넷에서 받은 스크립트를 바로 실행하는 명령" },
  { pattern: /\b(npm|bun|yarn|pnpm)\s+publish\b/, why: "패키지를 배포하는 명령" },
];
const QUESTION = /삭제|지우|지워|덮어|초기화|배포|결제|푸시|병합|delete|drop|remove|deploy|push|reset|overwrite|publish|force|merge/i;
const WRITERS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
/** 작업 폴더 안이어도 git 내부나 Claude 설정·훅을 바꾸는 곳. 하위 폴더(서브모듈·중첩 프로젝트)에 있어도 같다. */
const GUARDED = new Set([".git", ".claude"]);

/**
 * 링크를 풀어 실제 경로로 바꾼다. 아직 없는 파일이면 있는 가장 가까운 상위 폴더까지 푼다.
 * 가리키는 곳이 없는 링크는 어디에 써질지 글자만으로 알 수 없어(대상 안의 ..는 앞 링크를 따라간 뒤 적용된다) throw한다.
 */
export function real(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {}
  const up = dirname(p);
  if (up === p) return p;
  const parent = real(up);
  if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`가리키는 곳이 없는 링크입니다: ${p}`);
  return join(parent, basename(p));
}

/** 따옴표 친 heredoc 하나: 앞 글, 따옴표, 끝 표시, 뒤 글, 본문. 본문은 셸이 풀지 않는다. */
const HEREDOC = /^(.*?)<<-?[ \t]*(['"])(\w+)\2(.*)\n((?:.*\n)*?)[ \t]*\3[ \t]*$/gm;
/** heredoc을 받는 명령이 cat·tee로 파일에 적기만 하는지. 그 줄에 파이프나 치환이 있으면 아니다. */
function writesFile(before: string, after: string): boolean {
  if (/[|<()`]/.test(before + after)) return false;
  const command = `${before.split(/&&|;/).at(-1)} ${after.split(/&&|;/)[0]}`.trim();
  return /^tee\s/.test(command) || (/^cat\s/.test(command) && command.includes(">"));
}

/** 파일에 적기만 하는 heredoc의 본문을 명령에서 떼어 낸다. */
function splitWrites(command: string): { rest: string; written: string[] } {
  const written: string[] = [];
  const rest = command.replace(HEREDOC, (all: string, before: string, _q, _end, after: string, body: string) => {
    if (!writesFile(before, after)) return all;
    written.push(body);
    return before + after;
  });
  return { rest, written };
}

const SQL_CLIENT = /(^|[\s;&|(/'"])(psql|pgcli|mysql|mycli|mariadb|sqlite3|litecli|mongosh?|sqlcmd|sqlplus|duckdb|clickhouse(-client)?|snowsql|bq|usql)(?=[\s;'"]|$)/m;
/** SQL이 파일에 적는 글에만 있고, 같은 명령에서 DB 클라이언트를 부르지 않는지. */
function sqlOnlyWritten(command: string): boolean {
  const { rest } = splitWrites(command);
  return !SQL_CLIENT.test(rest) && !COMMANDS.some((c) => c.spare === sqlOnlyWritten && c.pattern.test(rest));
}

/** 셸이 바꾸지 않는 글자로만 된 명령을 낱말로 나눈다. 변수·글롭·파이프·괄호 등이 있으면 undefined. */
function words(segment: string): string[] | undefined {
  const text = segment.replace(/\s*(?:[12&]?>\s*\/dev\/null|2>&1)(?=\s|$)/g, "").trim();
  if (!/^(?:[^\s'"\\$`*?[\]{}()<>|&;#~!]|'[^']*'|"[^"$`\\]*"|[ \t])+$/.test(text)) return undefined;
  return (text.match(/(?:[^\s'"]|'[^']*'|"[^"]*")+/g) ?? []).map((w) => w.replace(/'([^']*)'|"([^"]*)"/g, (_, a?: string, b?: string) => a ?? b ?? ""));
}

/** 지워도 비서가 판단할 수 있는 곳: 작업 폴더나 임시 폴더의 안쪽. 그 폴더 자체, 작업 폴더를 품은 폴더, .git·.claude는 아니다. */
function removable(p: string, cwd: string): boolean {
  try {
    const target = real(p);
    const work = real(resolve(cwd));
    if (inside(target, work)) return false;
    return [work, real("/tmp"), real(tmpdir())].some((root) => target !== root && inside(root, target) && !guarded(relative(root, target)));
  } catch {
    return false;
  }
}

/** 지우는 대상을 모두 글자 그대로 알 수 있고, 그것이 모두 작업 폴더나 임시 폴더 안인지. */
function deletesInside(command: string, cwd: string): boolean {
  const { rest, written } = splitWrites(command);
  if (written.some((body) => RM.test(body) || FIND_DELETE.test(body))) return false;
  // 방금 만든 링크를 따라가는 삭제는 미리 알 수 없다.
  if (/\bln\s/.test(rest)) return false;
  // cd가 실패할 수도 있어 옮기기 전과 뒤의 폴더에서 모두 안쪽이어야 한다.
  let bases = [resolve(cwd)];
  for (const segment of rest.split(/&&|\|\||;|\n/)) {
    const moves = /\b(cd|pushd|popd)\b/.test(segment);
    if (!moves && !/\brm\b|\s-delete\b/.test(segment)) continue;
    const [name, ...args] = words(segment) ?? [];
    if (name === "cd" && args.length === 1 && args[0] && !args[0].startsWith("-")) {
      bases = [...new Set([...bases, ...bases.map((b) => resolve(b, args[0]!))])];
      if (bases.length > 16) return false;
      continue;
    }
    const targets = name === "rm" ? rmTargets(args) : name === "find" ? findRoots(args) : [];
    if (!targets.length || !targets.every((t) => t && bases.every((b) => removable(resolve(b, t), cwd)))) return false;
  }
  return true;
}

function rmTargets(args: string[]): string[] {
  const end = args.indexOf("--");
  return end < 0 ? args.filter((a) => !a.startsWith("-")) : [...args.slice(0, end).filter((a) => !a.startsWith("-")), ...args.slice(end + 1)];
}

/** 링크를 따라가거나 다른 명령을 부르는 find는 어디까지 지울지 알 수 없어 빈 목록이다. */
function findRoots(args: string[]): string[] {
  if (args.some((a) => /^-(follow|exec|execdir|ok|okdir)$/.test(a))) return [];
  const end = args.findIndex((a) => a.startsWith("-"));
  return args.slice(0, end);
}

/** p가 root이거나 그 안인지. */
function inside(root: string, p: string): boolean {
  const rel = relative(root, p);
  return !rel.startsWith("..") && !isAbsolute(rel);
}
// macOS 기본 파일 시스템은 대소문자를 가리지 않아 .Claude도 .claude다.
const guarded = (rel: string) => rel.split(sep).some((part) => GUARDED.has(part.toLowerCase()));

/** 위험한 요청인지. 내용을 보지 않고 허용하는 규칙은 이것을 따른다. */
export function needsHuman(tool: string, input: unknown, cwd: string): boolean {
  return tool === "Bash" ? COMMANDS.some((c) => c.pattern.test(commandOf(input))) : !!personReason(tool, input, cwd);
}

/** 비서가 판단하면 안 되고 사람에게 물어야 하면 그 이유. */
export function personReason(tool: string, input: unknown, cwd: string): string | undefined {
  if (tool === "AskUserQuestion") return QUESTION.test(JSON.stringify(input ?? {})) ? "삭제·배포 같은 일을 묻는 질문" : undefined;
  if (tool === "Bash") {
    const command = commandOf(input);
    return COMMANDS.find((c) => c.pattern.test(command) && !c.spare?.(command, cwd))?.why;
  }
  if (!WRITERS.has(tool)) return undefined;
  const i = (input ?? {}) as { file_path?: unknown; notebook_path?: unknown };
  try {
    const root = real(resolve(cwd));
    const target = real(resolve(cwd, String(i.file_path ?? i.notebook_path ?? "")));
    if (!inside(root, target)) return "작업 폴더 밖의 파일";
    return guarded(relative(root, target)) ? ".git이나 .claude 안의 파일" : undefined;
  } catch {
    return "어디에 쓰는지 확인할 수 없는 링크";
  }
}

const commandOf = (input: unknown) => String((input as { command?: unknown } | null | undefined)?.command ?? "");
