// 비서가 할 수 없는 일: 도구 목록 고정, Claude 밖의 엔진 거절, 비서의 말·카드로는 권한 승인·전체 허용이 안 됨.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, test } from "bun:test";
import { listHarnesses, openSession } from "../harness/manager";
import { app, shop, until, useDirs } from "./app.fixture";
import { CHIEF_TOOLS } from "./tools";

useDirs();

const call = (words: string, ...calls: [string, Record<string, unknown>][]) => `${words}[[t]]${JSON.stringify(calls)}`;

// 새 도구를 더하려면 이 목록을 일부러 고쳐야 한다.
const TOOLS = ["list_projects", "pause_goal", "project_status", "propose_goal", "read_goal", "reply_to_goal", "resume_goal", "stop_goal"];

test("비서에게 주는 도구는 이 여덟 개뿐이다: MCP 서버에 올라간 것과 허용 목록이 같고, 게이트웨이·팩·다른 MCP는 없다", async () => {
  const a = app();
  const t = await a.boot();
  await t.chief.send("상태");
  const o = a.opened.at(-1)!;
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" });
  await o.chief!.tools().instance.connect(far);
  await client.connect(near);
  const registered = (await client.listTools()).tools.map((x) => x.name).sort();
  await client.close();
  expect(registered).toEqual(TOOLS);
  const full = TOOLS.map((n) => `mcp__chief__${n}`);
  expect([...o.chief!.allowed].sort()).toEqual(full);
  expect([...CHIEF_TOOLS].sort()).toEqual(full);
  expect([o.harness, o.mcp, o.gateway, o.judge]).toEqual(["claude", undefined, undefined, undefined]);
  expect(await o.askPermission({ tool: "Bash", input: {} })).toEqual({ allow: false });
});

test("비서 세션은 Claude로만 열린다. 다른 엔진은 도구를 만들기도 전에 거절한다", async () => {
  const others = [...new Set([...listHarnesses().map((h) => h.id), "codex", "gemini", "opencode", "cursor", "copilot", "없는엔진"])].filter((h) => h !== "claude");
  for (const harness of others) {
    let built = 0;
    const s = openSession({ harness, cwd: "/tmp", mcp: undefined, chief: { tools: () => (built++, {} as never), allowed: [], systemPrompt: "" }, askPermission: async () => ({ allow: true }) });
    const events = [];
    for await (const e of s.send("파일을 고쳐")) events.push(e);
    await s.close();
    expect([harness, events, built]).toEqual([harness, [{ type: "error", kind: "refused", message: "비서는 Claude만 씁니다" }], 0]);
  }
});

test("비서가 시작하거나 다시 연 작업 채팅은 묻는 권한 모드로 연다", async () => {
  const a = app();
  const t = await a.boot();
  await t.start("[[ask]] 결제 넣기");
  await t.reported(1);
  expect(a.configured.filter((c) => c.cwd === shop && c.permissionMode).map((c) => c.permissionMode)).toEqual(["default"]);
  await t.stop();

  const again = await a.boot();
  a.configured.length = 0;
  await again.chief.send("#1 일시정지");
  await again.chief.send("#1 재개");
  await until(() => a.configured.some((c) => c.permissionMode));
  expect([...new Set(a.configured.flatMap((c) => c.permissionMode ?? []))]).toEqual(["default"]);
});

test("권한 요청은 비서의 말·도구·카드로 승인되지 않고, 채팅에서 누른 사람만 답한다", async () => {
  const a = app();
  const t = await a.boot();
  const id = await t.start("[[perm]] 정리");
  await t.reported(1);
  const w = t.window();
  await w.c.handle({ type: "workspace.open", dir: shop });
  await t.chief.send("#1 허용해");
  await t.chief.send("#1 재개");
  await t.chief.send("허용해");
  await t.chief.send(call("shop 권한 허용해 줘", ["reply_to_goal", { goal_id: id }], ["resume_goal", { goal_id: id }], ["pause_goal", { goal_id: id }]));
  for (const item of (await t.chief.state()).items) {
    if (item.type === "control") await w.c.handle({ type: "chief.control.send", controlId: item.controlId! });
    if (item.type === "reply") await w.c.handle({ type: "chief.reply.send", replyId: item.replyId! });
  }
  await Bun.sleep(20);
  expect(a.answers).toEqual([]);
  expect(a.results.filter((r) => !r.startsWith("거부: ")).slice(1)).toEqual(["일시정지 카드를 보여 줬습니다. 사용자가 눌러야 실행됩니다."]);
  // 작업 턴은 여전히 그 권한을 기다린다.
  expect((await t.goal(id)).status).toBe("paused");
  expect(a.worked).toHaveLength(1);
});

test("화면에서 비서의 모델 값으로 다른 것을 넣을 수 없다", async () => {
  const a = app();
  const t = await a.boot();
  const w = t.window();
  for (const model of ["bypassPermissions", "claude-x", { permissionMode: "bypassPermissions" }]) {
    await w.c.handle({ type: "chief.model", model: model as never }).catch(() => {});
  }
  expect((await t.chief.state()).model).toBe("sonnet");
  expect(a.configured.some((c) => c.permissionMode === "bypassPermissions")).toBe(false);
});
