// openClaude의 send 루프: 세션이 죽거나 턴이 실패했을 때. 실제 CLI 대신 가짜 AgentSession을 쓴다.
import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, Goal, ServerMsg } from "../../shared/protocol";
import { Connection, type ConnectionDeps } from "../connection";
import { GoalStore } from "../goal/store";
import { openSession, type ChatSession } from "./manager";

/** 턴 하나에 CLI가 내놓는 것. Error를 만나면 이터레이터가 throw한다. "exit"는 프로세스가 조용히 끝난 것. */
type Turn = Array<Record<string, unknown> | Error> | "exit" | "hang";

let turns: Turn[] = [];
let made: FakeSession[] = [];

/** yagami AgentSession처럼 모든 턴의 메시지를 async generator 하나로 내보낸다(throw·return 뒤에는 done만 준다). */
class FakeSession {
  sessionId?: string;
  contextWindow?: number;
  closed = false;
  private inbox: Turn[] = [];
  private wake = () => {};
  constructor(readonly opts: { options: { resume?: string } }) {
    made.push(this);
  }
  private push(t: Turn) {
    this.inbox.push(t);
    this.wake();
  }
  send() {
    if (this.closed) throw new Error("session is closed");
    this.push(turns.shift() ?? "hang");
  }
  async *[Symbol.asyncIterator]() {
    for (;;) {
      while (!this.inbox.length) await new Promise<void>((r) => (this.wake = r));
      const turn = this.inbox.shift()!;
      if (turn === "exit") return;
      if (turn === "hang") continue;
      for (const m of turn) {
        if (m instanceof Error) throw m;
        if (m.type === "system") this.sessionId = m.session_id as string;
        yield m;
      }
    }
  }
  close() {
    this.closed = true;
    this.push("exit");
  }
  async interrupt() {}
  async setModel() {}
  async setPermissionMode() {}
  async supportedModels() {
    return [];
  }
}

const real = { ...(await import("@justin06lee/yagami")) };
beforeAll(() => void mock.module("@justin06lee/yagami", () => ({ ...real, AgentSession: FakeSession })));
afterAll(() => void mock.module("@justin06lee/yagami", () => real));
beforeEach(() => {
  turns = [];
  made = [];
});

const init = { type: "system", subtype: "init", session_id: "s-1" };
const say = (text: string, error?: string) => ({ type: "assistant", message: { content: [{ type: "text", text }] }, ...(error ? { error } : {}) });
const ok = { type: "result", subtype: "success", is_error: false, result: "", total_cost_usd: 0.1 };
const apiError = (result: string, status?: number) => ({ type: "result", subtype: "success", is_error: true, result, total_cost_usd: 0.1, ...(status ? { api_error_status: status } : {}) });
const execError = { type: "result", subtype: "error_during_execution", is_error: true, errors: ["boom"], total_cost_usd: 0.1 };

const open = () => openSession({ harness: "claude", cwd: "/tmp", mcp: undefined, askPermission: async () => ({ allow: false }) });

/** 한 턴의 이벤트를 모은다. 끝나지 않으면(화면의 "생각 중…"이 안 끝나는 것) "hang". */
async function turn(s: ChatSession, text = "hi"): Promise<ChatEvent[] | "hang"> {
  const out: ChatEvent[] = [];
  const read = (async () => {
    for await (const e of s.send(text)) out.push(e);
    return out;
  })();
  return Promise.race([read, Bun.sleep(100).then(() => "hang" as const)]);
}
const kinds = (r: ChatEvent[] | "hang") => (r === "hang" ? r : r.map((e) => (e.type === "error" ? `error:${e.kind}` : e.type)));

test("이터레이터가 throw한 뒤의 다음 전송은 세션을 다시 만들어 이어 간다", async () => {
  turns = [[init, new Error("process crashed")], [say("다시 됨"), ok]];
  const s = open();
  expect(kinds(await turn(s))).toEqual(["error:failed"]);
  expect(kinds(await turn(s))).toEqual(["text", "done"]);
  expect(made).toHaveLength(2);
  expect(made[1]!.opts.options.resume).toBe("s-1");
});

test("CLI가 결과 없이 끝나면 조용히 끝내지 않고 오류를 알린 뒤 다음 전송에서 다시 만든다", async () => {
  turns = [[init, ok], "exit", [say("다시 됨"), ok]];
  const s = open();
  await turn(s);
  expect(kinds(await turn(s))).toEqual(["error:failed"]);
  expect(kinds(await turn(s))).toEqual(["text", "done"]);
  expect(made[1]!.opts.options.resume).toBe("s-1");
});

test("닫는 중인 채팅의 턴은 오류를 내지 않는다(닫은 탭이 되살아나지 않게)", async () => {
  turns = ["hang"];
  const s = open();
  const running = turn(s);
  await Bun.sleep(5);
  await s.close();
  expect(await running).toEqual([]);
});

test("이어 연 세션은 첫 전송 전에 설정을 바꿔도 이어 열기를 잃지 않는다", async () => {
  turns = [[say("ok"), ok]];
  const s = openSession({ harness: "claude", cwd: "/tmp", mcp: undefined, resume: "old", askPermission: async () => ({ allow: false }) });
  s.configure!({ effort: "high" });
  await turn(s);
  expect(made.at(-1)!.opts.options.resume).toBe("old");
});

test.each([
  ["API 오류(429)", [say("limit reached", "rate_limit"), apiError("limit reached", 429)], "error:limit"],
  ["로그인 만료", [say("Please run /login", "authentication_failed"), apiError("Please run /login", 401)], "error:needs-login"],
  ["그 밖의 API 오류", [apiError("API Error: 500")], "error:failed"],
  ["실행 중 오류", [execError], "error:failed"],
])("실패한 턴은 done이 아니라 error다: %s", async (_name, msgs, want) => {
  turns = [[init, ...msgs]];
  const got = kinds(await turn(open()));
  expect(got).toContain(want);
  // done이 나가면 웹이 대기열의 다음 메시지를 보낸다(web/src/store.ts의 chat.event done).
  expect(got).not.toContain("done");
});

test("실패한 턴도 세션 id와 비용을 싣는다(재시작 뒤 이어 열기, 목표 비용)", async () => {
  turns = [[init, execError]];
  const got = await turn(open());
  expect(got).not.toBe("hang");
  expect((got as ChatEvent[]).at(-1)).toMatchObject({ type: "error", sessionId: "s-1", costUsd: 0.1 });
});

test("사용자가 중단한 턴은 실패가 아니다", async () => {
  turns = ["hang"];
  const s = open();
  const running = turn(s);
  await Bun.sleep(5);
  await s.interrupt();
  made[0]!["push"]([init, { ...execError, terminal_reason: "aborted_streaming" }]);
  expect(kinds(await running)).toEqual(["done"]);
});

test("목표 루프는 사용 한도로 실패한 턴을 받으면 멈춘다", async () => {
  turns = [[init, say("limit reached", "rate_limit"), apiError("limit reached", 429)]];
  const tmp = await mkdtemp(path.join(tmpdir(), "sess-"));
  const sent: ServerMsg[] = [];
  let asked = 0;
  const c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }], open: openSession },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    goals: new GoalStore(),
    judge: async () => (asked++ ? new Promise(() => {}) : { decision: { action: "instruct", text: "해", note: "n" }, costUsd: 0 }),
    chatDir: path.join(tmp, "chats"),
  } satisfies ConnectionDeps);
  const goal = (): Goal | undefined => sent.flatMap((m) => (m.type === "goal.update" ? [m.goal] : [])).at(-1);
  try {
    await c.handle({ type: "workspace.open", dir: tmp });
    await c.handle({ type: "chat.open", harness: "claude", workspaceId: tmp });
    await c.handle({ type: "goal.start", workspaceId: tmp, chatId: "main", text: "목표" });
    for (let i = 0; i < 100 && goal()?.status !== "paused" && asked < 2; i++) await Bun.sleep(1);
    expect(goal()).toMatchObject({ status: "paused", pauseReason: "사용량 한도" });
  } finally {
    await c.close();
    await rm(tmp, { recursive: true, force: true });
  }
});
