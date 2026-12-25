// 처리되지 않은 오류를 ~/.gaon/logs/에 남긴다.
// 비밀값·대화 내용은 "찾아서 지우기"로는 다 못 막으므로, 남길 것만 골라 적는다:
// 오류 종류, 시스템 오류 코드, 앱 안에 실제로 있는 파일의 위치. 메시지·함수 이름·그 밖의 속성은 읽어도 쓰지 않는다.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { constants, homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BRAND } from "../shared/brand";

/**
 * 파일 하나 1MB, 최대 7개(모두 합쳐 7MB 안쪽), 14일 지난 것은 지운다.
 * 한 건이 수백 바이트라 1MB면 수천 건이고, 문제를 알아채고 살펴보기에 두 주면 넉넉하다.
 */
export const LIMITS = { fileBytes: 1024 * 1024, files: 7, days: 14 };
export type Limits = typeof LIMITS;

const MAX_FRAMES = 30;
const MAX_DEPTH = 3;
const LOG_NAME = /^error-\d{4}-\d{2}-\d{2}(\.1)?\.log$/;

export const logDir = () => path.join(homedir(), BRAND.settingsDir, "logs");

/** 읽다가 던지는 속성(getter)이 있어도 기록은 이어 간다. */
function read(value: unknown, key: string): unknown {
  try {
    return (value as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

/** 스택 한 줄의 위치. 앱 안에 실제로 있는 파일과 Node 내장 모듈만 남긴다(글에 섞인 가짜 줄이 통과하지 않게). */
function location(at: string, roots: string[]): string | null {
  const m = /^\s*at (?:.*\()?(.+?):(\d+):(\d+)\)?$/.exec(at);
  if (!m) return null;
  let file = m[1]!;
  const pos = `${m[2]}:${m[3]}`;
  if (file.startsWith("node:")) return isBuiltin(file) || /^node:internal(\/[a-z0-9_]+)+$/.test(file) ? `${file}:${pos}` : null;
  try {
    if (file.startsWith("file:")) file = fileURLToPath(file);
    file = file.split("?")[0]!;
    for (const root of roots) {
      const rel = path.relative(root, file);
      if (path.isAbsolute(file) && rel && !rel.startsWith("..") && !path.isAbsolute(rel) && existsSync(file)) return `${rel}:${pos}`;
    }
  } catch {
    // 경로로 읽을 수 없으면 버린다.
  }
  return null;
}

/** 오류 하나를 남겨도 되는 것만으로 적는다. */
export function describeError(error: unknown, roots: string[], depth = 0): string[] {
  const pad = "  ".repeat(depth + 1);
  const stack = typeof error === "object" && error ? read(error, "stack") : undefined;
  // 글·객체를 그대로 던진 경우. 내용이 무엇인지 알 수 없어 형식만 적는다.
  if (typeof stack !== "string") return [`${pad}(Error가 아닌 값: ${error === null ? "null" : typeof error})`];
  const name = read(error, "name");
  const code = read(error, "code");
  const safeName = typeof name === "string" && /^([A-Z][A-Za-z]{0,40})?Error$/.test(name) ? name : "Error";
  const safeCode = typeof code === "string" && (code in constants.errno || /^ERR_[A-Z0-9_]{1,60}$/.test(code)) ? ` ${code}` : "";
  const lines = [`${pad}${safeName}${safeCode}`];
  const message = read(error, "message");
  const after = typeof message === "string" && message && stack.includes(message) ? stack.slice(stack.indexOf(message) + message.length) : stack;
  const frames = after.split("\n").flatMap((l) => location(l, roots) ?? []);
  lines.push(...frames.slice(0, MAX_FRAMES).map((f) => `${pad}  at ${f}`));
  if (depth < MAX_DEPTH) {
    const cause = read(error, "cause");
    if (cause !== undefined) lines.push(`${pad}원인:`, ...describeError(cause, roots, depth + 1));
    const many = read(error, "errors");
    if (Array.isArray(many)) for (const e of many.slice(0, 3)) lines.push(`${pad}묶인 오류:`, ...describeError(e, roots, depth + 1));
  }
  return lines;
}

/** 오래됐거나 개수를 넘는 로그를 지운다. 우리가 만든 이름의 보통 파일만 건드린다. */
export function pruneLogs(dir: string = logDir(), limits: Limits = LIMITS, now: number = Date.now()): void {
  try {
    const files = readdirSync(dir)
      .filter((n) => LOG_NAME.test(n))
      .map((n) => ({ file: path.join(dir, n), stat: lstatSync(path.join(dir, n)) }))
      .filter((f) => f.stat.isFile())
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    files.forEach((f, i) => {
      if (i >= limits.files || now - f.stat.mtimeMs > limits.days * 86_400_000) rmSync(f.file, { force: true });
    });
  } catch {
    // 폴더가 없거나 읽을 수 없으면 지울 것도 없다.
  }
}

/** 한 건을 덧붙인다. 죽는 중에도 남도록 동기로 쓰고, 어떤 실패도 밖으로 내보내지 않는다. */
export function writeLog(entry: string, dir: string = logDir(), limits: Limits = LIMITS, now: Date = new Date()): void {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const file = path.join(dir, `error-${day}.log`);
    const data = Buffer.from(entry).subarray(0, limits.fileBytes);
    const size = existsSync(file) ? statSync(file).size : 0;
    // 넘치면 지금 파일을 .1로 밀고 새로 쓴다(그날의 더 옛 기록은 버린다).
    if (size && size + data.length > limits.fileBytes) renameSync(file, path.join(dir, `error-${day}.1.log`));
    appendFileSync(file, data, { mode: 0o600 });
    pruneLogs(dir, limits, now.getTime());
  } catch {
    // 로그를 못 써도 앱은 그대로 돈다. 여기서 다시 오류를 내면 되풀이된다.
  }
}

type Proc = Pick<NodeJS.Process, "on" | "versions">;

/**
 * 처리되지 않은 예외와 Promise 거부를 기록한다. 종료하거나 계속 도는 기존 동작은 바꾸지 않는다.
 * - Node: 거부도 예외로 올라오므로 monitor 하나면 된다. 여기에 거부 리스너를 달면 죽어야 할 프로세스가 살아남는다.
 * - Electron 메인: 거부는 경고만 하고 계속 돌며 monitor에 오지 않는다. 리스너를 달고, 리스너 때문에 사라지는 경고를 대신 찍는다.
 */
export function installErrorLog(source: "server" | "desktop", opts: { roots: string[]; dir?: string; proc?: Proc }): void {
  const proc: Proc = opts.proc ?? process;
  const record = (kind: string, error: unknown) => {
    try {
      writeLog(`${new Date().toISOString()} [${source}] ${kind}\n${describeError(error, opts.roots).join("\n")}\n`, opts.dir);
    } catch {
      // 위와 같은 이유.
    }
  };
  proc.on("uncaughtExceptionMonitor", (error: Error, origin: string) => record(origin === "unhandledRejection" ? "unhandledRejection" : "uncaughtException", error));
  if (proc.versions.electron) {
    proc.on("unhandledRejection", (reason: unknown) => {
      record("unhandledRejection", reason);
      console.warn("UnhandledPromiseRejectionWarning:", reason);
    });
  }
  pruneLogs(opts.dir);
}
