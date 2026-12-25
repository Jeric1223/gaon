import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describeError, installErrorLog, pruneLogs, writeLog } from "./log";

const ROOT = path.resolve(import.meta.dirname, "..");
let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "gaon-log-"));
});
afterEach(async () => {
  await chmod(tmp, 0o700);
  await rm(tmp, { recursive: true, force: true });
});

const logs = () => path.join(tmp, ".gaon", "logs");
async function allText(dir = logs()): Promise<string> {
  const names = await readdir(dir).catch(() => []);
  return (await Promise.all(names.map((n) => readFile(path.join(dir, n), "utf8")))).join("");
}
/** 임시 HOME에서 실제 node 프로세스를 띄운다. */
const run = (kind: "throw" | "reject", hook = true) =>
  spawnSync("node", ["--import", "tsx", "server/log.fixture.ts", kind], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, HOME: tmp, HOOK: hook ? "1" : "0" }, timeout: 20_000 });

for (const [kind, label] of [["throw", "uncaughtException"], ["reject", "unhandledRejection"]] as const) {
  test(`${label}: 기록을 남기고, 죽는 동작은 그대로다`, async () => {
    const without = run(kind, false);
    expect(await allText()).toBe("");
    const withLog = run(kind);
    expect([withLog.status, withLog.stdout]).toEqual([without.status, without.stdout]);
    expect(withLog.status).toBe(1);
    const text = await allText();
    expect(text).toContain(`[server] ${label}\n  TypeError\n    at server/log.fixture.ts:`);
    expect(text).toContain("원인:\n    Error\n");
    expect(text).not.toContain("FAKEFAKE");
    expect(text).not.toContain("삼성전자");
  }, 30_000);
}

test("Electron에서는 거부 리스너를 달아 기록하고, Node에서는 달지 않는다", async () => {
  const listen = (electron?: string) => {
    const on: Record<string, (...a: any[]) => void> = {};
    const proc = { versions: { ...(electron ? { electron } : {}) }, on: (e: string, f: (...a: any[]) => void) => ((on[e] = f), proc) };
    installErrorLog("desktop", { roots: [ROOT], dir: logs(), proc: proc as any });
    return on;
  };
  expect(Object.keys(listen())).toEqual(["uncaughtExceptionMonitor"]);
  const on = listen("45.0.0");
  expect(Object.keys(on)).toEqual(["uncaughtExceptionMonitor", "unhandledRejection"]);
  const warn = console.warn;
  const warned: unknown[] = [];
  console.warn = (...a) => void warned.push(a);
  try {
    on.unhandledRejection!(new RangeError("x"));
  } finally {
    console.warn = warn;
  }
  expect(await allText()).toContain("[desktop] unhandledRejection\n  RangeError\n");
  expect(warned).toHaveLength(1);
});

test("파일이 한도를 넘으면 .1로 밀고 그날 파일은 둘을 넘지 않는다", async () => {
  const limits = { fileBytes: 100, files: 7, days: 14 };
  const now = new Date(2026, 0, 2, 12);
  for (const c of ["a", "b", "c", "d", "e"]) writeLog(`${c.repeat(59)}\n`, logs(), limits, now);
  expect((await readdir(logs())).sort()).toEqual(["error-2026-01-02.1.log", "error-2026-01-02.log"]);
  for (const n of await readdir(logs())) expect((await stat(path.join(logs(), n))).size).toBeLessThanOrEqual(100);
  expect(await readFile(path.join(logs(), "error-2026-01-02.log"), "utf8")).toStartWith("eee");
  writeLog("z".repeat(500), logs(), limits, new Date(2026, 0, 3, 12));
  expect((await stat(path.join(logs(), "error-2026-01-03.log"))).size).toBe(100);
});

test("오래된 것과 개수를 넘는 로그만 지우고 다른 파일은 둔다", async () => {
  await mkdir(logs(), { recursive: true });
  const now = Date.now();
  const make = async (name: string, ageDays: number) => {
    const file = path.join(logs(), name);
    await writeFile(file, "x");
    const t = new Date(now - ageDays * 86_400_000);
    await utimes(file, t, t);
  };
  await make("error-2026-01-01.log", 30);
  await make("error-2026-01-10.log", 3);
  await make("error-2026-01-11.log", 2);
  await make("error-2026-01-12.log", 1);
  await make("내 메모.txt", 30);
  pruneLogs(logs(), { fileBytes: 100, files: 2, days: 14 }, now);
  expect((await readdir(logs())).sort()).toEqual(["error-2026-01-11.log", "error-2026-01-12.log", "내 메모.txt"]);
});

test("비밀값·대화 문장은 메시지·스택·cause·속성 어디에 있어도 기록되지 않는다", async () => {
  const TOKEN = "sk-ant-api03-FAKEFAKEFAKE";
  const SECRET = "TOSSSECRET9f8e7d";
  const TALK = "내일 삼성전자 100주 사 줘";
  const leaks = [TOKEN, SECRET, TALK, "삼성전자"];

  // 메시지(여러 줄, 가짜 스택 줄 포함)와 속성
  const inMessage = Object.assign(new Error(`실패: ${TOKEN}\n    at ${SECRET} (/${TALK}:1:1)\n    at ${ROOT}/${SECRET}:2:2`), {
    token: TOKEN,
    input: { text: TALK },
    code: SECRET,
  });
  // 만든 뒤에 message를 바꾸면 stack에는 옛 글이 남는다.
  const stale = new Error(`${TALK}\n    at /tmp/${TOKEN}:1:1\n    at node:${SECRET}:1:1`);
  void stale.stack;
  stale.message = "바뀜";
  // 함수 이름이 곧 비밀값인 경우
  const holder: Record<string, () => Error> = { [SECRET]: () => new Error("x") };
  const inName = holder[SECRET]!();
  inName.name = TALK;
  const throwing = new Error("x");
  Object.defineProperty(throwing, "cause", {
    get() {
      throw new Error(TOKEN);
    },
  });
  const cases: unknown[] = [
    inMessage,
    stale,
    inName,
    throwing,
    new Error("바깥", { cause: inMessage }),
    new Error("바깥", { cause: TALK }),
    new Error("바깥", { cause: { token: TOKEN } }),
    new AggregateError([new Error(TOKEN), SECRET], TALK),
    Object.assign(new Error("x"), { stack: `${TOKEN}\n    at ${TALK}` }),
    TOKEN,
    { message: TALK },
    null,
  ];
  for (const error of cases) writeLog(`${describeError(error, [ROOT]).join("\n")}\n`, logs());
  const text = await allText();
  for (const leak of leaks) expect(text).not.toContain(leak);
  // 아무것도 안 적어서 통과한 것이 아닌지: 종류와 앱 안 위치는 남는다.
  expect(text).toContain("AggregateError");
  expect(text).toContain("at server/log.test.ts:");
  expect(text).toContain("(Error가 아닌 값: string)");
});

test("로그 폴더를 만들 수 없거나 쓸 수 없어도 던지지 않는다", async () => {
  await writeFile(path.join(tmp, ".gaon"), "폴더가 아닌 파일");
  expect(() => writeLog("x\n", logs())).not.toThrow();
  expect(() => pruneLogs(logs())).not.toThrow();
  await rm(path.join(tmp, ".gaon"));
  await chmod(tmp, 0o500);
  expect(() => writeLog("x\n", logs())).not.toThrow();
});

test("로그를 못 쓰는 프로세스도 기록이 없을 때와 똑같이 끝난다", async () => {
  await writeFile(path.join(tmp, ".gaon"), "폴더가 아닌 파일");
  for (const kind of ["throw", "reject"] as const) {
    const without = run(kind, false);
    const withLog = run(kind);
    expect([withLog.status, withLog.stdout]).toEqual([without.status, without.stdout]);
    // 로그 쓰기 실패가 새 오류로 새어 나오지 않는다.
    expect(withLog.stderr).not.toContain("ENOTDIR");
  }
}, 40_000);
