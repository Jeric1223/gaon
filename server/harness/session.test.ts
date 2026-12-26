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

/** replay-user-messages가 되돌려 주는 내 메시지. */
const replay = (uuid: string, content: unknown, extra: Record<string, unknown> = {}) => ({ type: "user", uuid, isReplay: true, parent_tool_use_id: null, message: { content }, ...extra });

test("되돌려 받은 내 메시지의 uuid를 턴마다 한 번 checkpoint로 알린다", async () => {
  turns = [[init, replay("u-1", "hi"), replay("u-later", "나중에 끼어든 글"), say("답"), ok], [replay("u-2", [{ type: "image" }, { type: "text", text: "" }]), ok]];
  const s = open();
  expect(await turn(s)).toEqual([{ type: "checkpoint", uuid: "u-1" }, { type: "text", text: "답" }, expect.objectContaining({ type: "done" })]);
  expect(await turn(s)).toEqual([{ type: "checkpoint", uuid: "u-2" }, expect.objectContaining({ type: "done" })]);
});

test("도구 결과·서브에이전트·압축 요약·로컬 명령 출력·중단 표시의 uuid는 checkpoint가 아니다", async () => {
  turns = [[
    init,
    { type: "user", uuid: "no-replay", parent_tool_use_id: null, message: { content: "hi" } },
    replay("result", [{ type: "tool_result", tool_use_id: "t1" }]),
    replay("sub", "서브에이전트 지시", { parent_tool_use_id: "t1" }),
    replay("summary", "지난 대화 요약", { isSynthetic: true }),
    replay("local", "<local-command-stdout>Compacted </local-command-stdout>"),
    replay("stopped", [{ type: "text", text: "[Request interrupted by user]" }]),
    ok,
  ]];
  expect((await turn(open()) as ChatEvent[]).filter((e) => e.type === "checkpoint")).toEqual([]);
});

test("파일 체크포인트는 파일을 고치는 채팅에서만 켠다", () => {
  const ask = async () => ({ allow: false });
  const base = { harness: "claude", cwd: "/tmp", mcp: undefined, askPermission: ask };
  const options = (extra: object) => {
    openSession({ ...base, ...extra });
    return made.at(-1)!.opts.options as Record<string, unknown>;
  };
  for (const on of [{}, { resume: "old" }, { resume: "old", fork: true }, { untrusted: true }]) {
    expect(options(on)).toMatchObject({ enableFileCheckpointing: true, extraArgs: { "replay-user-messages": null } });
  }
  for (const off of [{ chatOnly: true }, { judge: { tools: {} } }]) expect(options(off).enableFileCheckpointing).toBeUndefined();
});

test("되돌리기가 실패해 세션을 거듭 다시 만들어도 대화(세션 id)를 잃지 않는다", async () => {
  turns = [[init, ok]];
  const s = open();
  await turn(s);
  // 가짜 세션에는 rewindFiles가 없어 실패하고, 다음 호출은 세션을 새로 만든다.
  for (let i = 0; i < 3; i++) await expect(s.rewind!("u", true)).rejects.toThrow();
  expect(made.slice(1).map((m) => m.opts.options.resume)).toEqual(["s-1", "s-1"]);
  expect(openSession({ harness: "claude", cwd: "/tmp", mcp: undefined, chatOnly: true, askPermission: async () => ({ allow: false }) }).rewind).toBeUndefined();
});

test("비서 세션은 정해 둔 설정과 비서 MCP만 받고, bypass·게이트웨이·체크포인트가 없으며 권한을 거절한다", async () => {
  turns = [[init, ok]];
  let built = 0;
  const gateway = { url: "http://127.0.0.1:1/mcp", headers: { authorization: "Bearer x" }, allowedTools: ["get_price"] };
  const s = openSession({ harness: "claude", cwd: "/tmp/work", mcp: undefined, gateway, chief: { tools: () => ({ built: ++built }) as never, allowed: ["mcp__chief__list_projects"], systemPrompt: "비서" }, askPermission: async () => ({ allow: true }) });
  for await (const _ of s.send("x")) void _;
  const opts = made.at(-1)!.opts as unknown as { parity: string; cwd: string; options: Record<string, unknown>; onPermission(r: unknown): Promise<{ behavior: string }> };
  expect({ parity: opts.parity, cwd: opts.cwd }).toEqual({ parity: "isolated", cwd: "/tmp/work" });
  expect(opts.options).toEqual({
    tools: [],
    strictMcpConfig: true,
    skills: [],
    plugins: [],
    settings: { disableAllHooks: true },
    permissionMode: "default",
    maxTurns: 12,
    env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", ENABLE_TOOL_SEARCH: "false" },
    mcpServers: { chief: { built: 1 } },
    allowedTools: ["mcp__chief__list_projects"],
    systemPrompt: "비서",
  });
  // 화면이 허용한다고 해도 거절한다.
  expect(await opts.onPermission({ toolName: "Bash", input: {} })).toMatchObject({ behavior: "deny" });
  expect(s.rewind).toBeUndefined();
});

test("비서는 Claude에서만 연다", async () => {
  const s = openSession({ harness: "codex", cwd: "/tmp", mcp: undefined, chief: { tools: () => ({}) as never, allowed: [], systemPrompt: "" }, askPermission: async () => ({ allow: false }) });
  const events: ChatEvent[] = [];
  for await (const e of s.send("x")) events.push(e);
  expect(events).toEqual([{ type: "error", kind: "refused", message: "비서는 Claude만 씁니다" }]);
});
