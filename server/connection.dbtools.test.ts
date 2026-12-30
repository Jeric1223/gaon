// 채팅의 AI에게 DB 도구를 싣는 조건과, 부를 때의 허용·턴 출처·중단. 가짜 하네스와 가짜 DB를 쓴다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, Goal, ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import { DbAccess } from "./db/access";
import { stripMentions } from "./db/mentionBlock";
import { stripIntro } from "./history/claude";
import { MAKER_INSTRUCTION } from "./maker/instruction";
import type { DbToolResult } from "./db/tools";
import { fakeDb } from "./db/fake.fixture";
import { DbConnectionStore } from "./db/store";
import type { Decision } from "./goal/judge";
import { GoalStore } from "./goal/store";
import { type OpenSessionOptions, sessionMcp } from "./harness/manager";
import { forPhone, toolDetail } from "./phone/view";

let dir: string;
beforeEach(async () => void (dir = await realpath(await mkdtemp(path.join(tmpdir(), "gaon-dbt-")))));
afterEach(() => rm(dir, { recursive: true, force: true }));

const until = async (ok: () => unknown) => {
  for (let i = 0; i < 300 && !ok(); i++) await Bun.sleep(3);
  expect(ok()).toBeTruthy();
};
const textOf = (r: DbToolResult) => r.content.map((c) => c.text).join("\n");

/** 턴마다 조회를 한 번 한다. */
async function setup(over: Partial<ConnectionDeps> = {}, sql = "SELECT 1") {
  const vault = new Map<string, string>();
  const dbs = new DbConnectionStore({ get: async (k) => vault.get(k), set: async (k, v) => void vault.set(k, v), delete: async (k) => void vault.delete(k) });
  const config = { name: "로컬", kind: "mysql" as const, host: "db.internal", port: 3306, user: "u", database: "app", ssl: "off" as const, readOnly: false };
  const connId = await dbs.save(config, "CANARY-pw");
  const db = fakeDb();
  const sent: ServerMsg[] = [];
  const opened: OpenSessionOptions[] = [];
  const results: DbToolResult[] = [];
  const decisions: Decision[] = [];
  const texts: string[] = [];
  const c = new Connection((m) => sent.push(m), {
    chatDir: path.join(dir, "no-chat"),
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [],
      open: (o) => {
        opened.push(o);
        return {
          async *send(text: string): AsyncGenerator<ChatEvent> {
            texts.push(text);
            if (o.db) results.push(await o.db.call("query", { sql }));
            yield { type: "done" };
          },
          interrupt: async () => {},
          close: async () => {},
          options: async () => ({ models: [{ id: "sonnet", label: "Sonnet", efforts: [] }], permissionModes: [] }),
        };
      },
    },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    dbs,
    openDb: db.open,
    dbAccess: new DbAccess(),
    goals: new GoalStore(),
    judge: async () => {
      const decision = decisions.shift();
      if (!decision) await new Promise(() => {});
      return { decision: decision!, costUsd: 0 };
    },
    ...over,
  });
  await c.handle({ type: "workspace.open", dir });
  const allow = (on = true) => c.handle({ type: "db.access.set", workspaceId: dir, connId, allow: on });
  const open = (chatId = "main", more: Record<string, unknown> = {}) => c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId, ...more });
  const say = (origin?: "phone", chatId = "main") => c.handle({ type: "chat.send", workspaceId: dir, chatId, text: "물어봄" }, origin);
  return { c, db, dbs, texts, sent, opened, results, decisions, connId, config, allow, open, say };
}

test("허용한 접속이 있는 프로젝트의 새 Claude 채팅에만 싣고, 전체 허용에서도 도구는 네 개뿐이다", async () => {
  const t = await setup();
  await t.open("before");
  await t.allow();
  await t.open("after");
  await t.open("codex", { harness: "codex" });
  expect(t.opened.map((o) => !!o.db)).toEqual([false, true, false]);
  expect(t.sent.filter((m) => m.type === "chat.ready").map((m) => m.db)).toEqual([undefined, true, undefined]);
  const o = t.opened[1]!;
  expect(o.db!.allowed).toEqual(["list_connections", "describe", "query", "suggest_sql"].map((n) => `mcp__gaon_db__${n}`));
  expect(Object.keys(sessionMcp(o))).toEqual(["gaon_db"]);
  // 비서·일반 채팅·믿지 않는 폴더에는 싣지 않는다. 개인 MCP와 이름이 겹치면 가온 것이 이긴다.
  for (const not of [{ judge: {} as never }, { chatOnly: true }, { untrusted: true as const }, { chief: {} as never }]) expect(sessionMcp({ ...o, ...not }).gaon_db).toBeUndefined();
  expect(sessionMcp({ ...o, userMcp: { gaon_db: { type: "http", url: "http://x" } } }).gaon_db).toMatchObject({ type: "sdk" });
  await t.c.close();
});

test("창 없는 호스트의 채팅과 직접 고른 가지의 worktree 채팅에는 싣지 않는다", async () => {
  const host = await setup({ headless: true });
  await host.allow();
  await host.open();
  expect(host.opened[0]!.db).toBeUndefined();
  await host.c.close();

  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
  git("init", "-q");
  await writeFile(path.join(dir, "a"), "a");
  git("add", ".");
  git("commit", "-qm", "i");
  git("branch", "theirs");
  const root = await mkdtemp(path.join(tmpdir(), "gaon-dbt-wt-"));
  const t = await setup({ worktreeRoot: root });
  await t.allow();
  await t.open("theirs", { worktree: "theirs", branch: "theirs" });
  await t.open("own", { worktree: "own" });
  expect(t.opened.map((o) => !!o.db)).toEqual([false, true]);
  await t.c.close();
  await rm(root, { recursive: true, force: true });
});

test("맥에서 보낸 턴은 조회하고, 결과는 자료로 감싸며 화면에는 접속 이름·행 수·시간만 간다", async () => {
  const t = await setup();
  await t.allow();
  await t.open();
  await t.say();
  const [r] = t.results;
  expect(r!.isError).toBeUndefined();
  expect(JSON.parse(r!.content[0]!.text).gaon_db).toMatchObject({ connId: t.connId, name: "로컬", rows: 2 });
  expect(textOf(r!)).toContain("<자료>");
  for (const secret of ["CANARY-pw", "db.internal"]) expect(textOf(r!)).not.toContain(secret);
  expect(t.db.sessions.at(-1)!.config.readOnly).toBe(true);
  // 턴 밖에서는 부를 수 없다.
  expect(textOf(await t.opened[0]!.db!.call("query", { sql: "SELECT 1" }))).toContain("지금은");
  await t.c.close();
});

test("끄면 열린 채팅에서도 바로 거절하고, 접속을 바꾸면 허용이 사라진다", async () => {
  const t = await setup();
  await t.allow();
  await t.open();
  await t.allow(false);
  await t.say();
  expect(textOf(t.results[0]!)).toContain("허용한 DB 접속이 없습니다");
  await t.allow();
  await t.c.handle({ type: "db.save", requestId: "r", id: t.connId, config: { ...t.config, host: "other" }, password: "" });
  await until(() => t.sent.some((m) => m.type === "db.form"));
  await t.say();
  expect(t.results[1]!.isError).toBe(true);
  expect(t.db.sessions).toHaveLength(0);
  await t.c.close();
});

test("쓰기·여러 문장은 실행하지 않고, 접속이 여러 개면 사용자에게 묻게 한다", async () => {
  const t = await setup({}, "SELECT * INTO OUTFILE '/tmp/x' FROM t");
  await t.allow();
  await t.open();
  await t.say();
  expect(textOf(t.results[0]!)).toContain("실행하지 않았습니다");
  const second = await t.dbs.save({ ...t.config, name: "운영" }, "pw");
  await t.c.handle({ type: "db.access.set", workspaceId: dir, connId: second, allow: true });
  await t.say();
  expect(textOf(t.results[1]!)).toContain("사용자에게 물어보세요");
  expect(t.db.sessions).toHaveLength(0);
  await t.c.close();
});

test("DB 오류의 비밀번호·호스트·사용자는 가린다", async () => {
  const t = await setup();
  await t.allow();
  await t.open();
  t.db.refuse = "Access denied for user 'u'@'10.0.0.1' (CANARY-pw) at db.internal";
  await t.say();
  for (const secret of ["CANARY-pw", "db.internal", "10.0.0.1", "'u'"]) expect(textOf(t.results[0]!)).not.toContain(secret);
  await t.c.close();
});

test("폰·봇에서 온 턴은 거절한다", async () => {
  const t = await setup();
  await t.allow();
  await t.open();
  await t.say("phone");
  expect(textOf(t.results[0]!)).toContain("폰·봇");
  await t.say();
  expect(t.results[1]!.isError).toBeUndefined();
  // 폰은 허용을 읽지도 바꾸지도 못한다.
  for (const m of [{ type: "db.access.get", workspaceId: dir }, { type: "db.access.set", workspaceId: dir, connId: t.connId, allow: false }] as const) {
    t.sent.length = 0;
    await t.c.handle(m, "phone");
    expect(t.sent).toEqual([{ type: "error", message: "폰에서 쓸 수 없는 명령입니다" }]);
  }
  await t.c.close();
});

test("폰이 시작하거나 말을 보탠 목표의 턴은 거절한다. 화면이 실어 보낸 phone 값은 버린다", async () => {
  const go: Decision = { action: "instruct", text: "해", note: "n" };
  const done: Decision = { action: "done", evidence: "e", note: "n" };
  for (const [origin, more, blocked] of [["phone", {}, true], [undefined, {}, false], [undefined, { phone: true }, false]] as const) {
    const t = await setup({ goals: new GoalStore() });
    await t.allow();
    await t.open();
    t.decisions.push(go, done);
    await t.c.handle({ type: "goal.start", workspaceId: dir, chatId: "main", text: "목표", ...more } as never, origin);
    await until(() => t.results.length);
    expect(textOf(t.results[0]!).includes("폰·봇")).toBe(blocked);
    await t.c.close();
  }
  // 도는 목표에 폰이 채팅으로 말을 걸면 그 뒤의 목표 턴도 거절한다.
  const t = await setup();
  await t.allow();
  await t.open();
  await t.c.handle({ type: "goal.start", workspaceId: dir, chatId: "main", text: "목표" });
  await t.say("phone");
  await t.c.handle({ type: "goal.list", workspaceId: dir });
  expect((t.sent.at(-1) as { goals: Goal[] }).goals[0]!.phone).toBe(true);
  await t.c.close();
});

test("응답을 멈추거나 채팅을 닫으면 도는 조회를 취소하고 세션을 닫는다", async () => {
  for (const stop of ["chat.interrupt", "chat.close"] as const) {
    const t = await setup({}, "SELECT slow");
    await t.allow();
    await t.open();
    const turn = t.say();
    await until(() => t.db.sessions[0]?.ran.length);
    await t.c.handle({ type: stop, workspaceId: dir, chatId: "main" });
    await turn;
    expect([t.db.sessions[0]!.log, t.db.sessions[0]!.closed]).toEqual([["cancel"], true]);
    expect(textOf(t.results[0]!)).toContain("취소했습니다");
    await t.c.close();
  }
});

test("폰에는 DB 결과 원문을 보내지 않는다", () => {
  const output = '{"gaon_db":{"connId":"c","name":"n"}}\nSECRET-ROW';
  const items = [{ type: "tool" as const, id: "1", name: "mcp__gaon_db__query", status: "started" as const, input: { sql: "SELECT 1" } }, { type: "tool" as const, id: "1", name: "", status: "completed" as const, output }];
  expect(toolDetail(items, "1")).toMatchObject({ hidden: true });
  expect(JSON.stringify(toolDetail(items, "1"))).not.toContain("SECRET-ROW");
  expect(JSON.stringify(forPhone({ type: "chat.event", workspaceId: "w", chatId: "c", event: items[1]! }))).not.toContain("SECRET-ROW");
});

test("이어달리기의 단계 세션도 원래 채팅의 DB 도구를 쓴다", async () => {
  const t = await setup();
  await t.allow();
  await t.open();
  t.decisions.push({ action: "instruct", text: "해", note: "n" });
  await t.c.handle({ type: "goal.start", workspaceId: dir, chatId: "main", text: "목표", relay: { stages: [{ name: "계획", model: "sonnet" }, { name: "구현", model: "sonnet" }] } });
  await until(() => t.results.length);
  expect(t.opened).toHaveLength(2);
  expect(t.results[0]!.isError).toBeUndefined();
  await t.c.close();
});

test("#으로 고른 테이블의 구조를 맥에서 보낸 글에만 함께 주고, 화면의 내 메시지는 그대로다", async () => {
  const t = await setup();
  await t.allow();
  await t.open();
  const said = async (text: string, origin?: "phone") => {
    t.sent.length = 0;
    await t.c.handle({ type: "chat.send", workspaceId: dir, chatId: "main", text }, origin);
    return t.texts.at(-1)!;
  };
  const first = await said("#로컬.people 설명");
  expect(first).toContain("app.people (id int PK");
  expect(stripMentions(stripIntro(first, MAKER_INSTRUCTION))).toEndWith("#로컬.people 설명");
  const second = await said("#로컬.people 다시");
  expect(stripMentions(second)).toBe("#로컬.people 다시");
  expect(await said("#로컬.people", "phone")).toBe("#로컬.people");
  expect((t.sent.find((m) => m.type === "chat.user") as { text: string }).text).toBe("#로컬.people");
  t.db.refuse = "refused";
  expect(await said("#로컬.people 못 읽음")).toContain("구조를 읽지 못했습니다");
  await t.allow(false);
  t.db.refuse = undefined;
  expect(await said("#로컬.people")).toBe("#로컬.people");
  await t.c.close();
});

test("구조를 읽는 사이에 멈추면 보내지 않고 턴을 끝낸다", async () => {
  const t = await setup({ openDb: () => new Promise(() => {}) });
  await t.allow();
  await t.open();
  t.sent.length = 0;
  const turn = t.c.handle({ type: "chat.send", workspaceId: dir, chatId: "main", text: "#로컬.people" });
  await Bun.sleep(20);
  await t.c.handle({ type: "chat.interrupt", workspaceId: dir, chatId: "main" });
  await turn;
  expect(t.texts).toEqual([]);
  expect(t.sent.some((m) => m.type === "chat.event" && m.event.type === "done")).toBe(true);
  await t.c.close();
});
