import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import type { PermissionReply } from "./harness/manager";
import type { PhoneService } from "./phone/service";
import { Hub, type HubEvent } from "./phone/hub";
import { BotRelay } from "./bots/relay";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "conn-phone-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

function setup() {
  const sent: ServerMsg[] = [];
  const hub = new Hub();
  const events: HubEvent[] = [];
  hub.subscribe((e) => events.push(e));
  let ask: ((tool: string) => Promise<PermissionReply>) | undefined;
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [],
      open: (o) => {
        ask = (tool) => o.askPermission!({ tool, input: { cmd: "ls" } });
        return {
          async *send(text: string): AsyncGenerator<ChatEvent> {
            yield { type: "text", text: `re:${text.slice(-2)}` };
            yield { type: "done" };
          },
          interrupt: async () => {},
          close: async () => {},
        };
      },
    },
    startGateway: async () => {
      throw new Error("미사용");
    },
    hub,
  };
  const c = new Connection((m) => sent.push(m), deps);
  return { c, sent, hub, events, ask: (tool: string) => ask!(tool) };
}

const open = async (c: Connection) => {
  const dir = path.join(tmp, "proj");
  await mkdir(dir, { recursive: true });
  await c.handle({ type: "workspace.open", dir });
  await c.handle({ type: "chat.open", harness: "claude" });
  return dir;
};

test("Connection은 hub에 등록하고 close하면 빠진다", async () => {
  const { c, hub } = setup();
  expect(hub.snapshot()).toHaveLength(1);
  await c.close();
  expect(hub.snapshot()).toHaveLength(0);
});

test("채팅 이벤트가 hub 구독자에게도 가고, 스냅샷에 지난 대화가 쌓인다", async () => {
  const { c, hub, events } = setup();
  const dir = await open(c);
  await c.handle({ type: "chat.send", text: "hello" });
  const types = events.map((e) => e.msg.type);
  expect(types).toContain("chat.ready");
  expect(types).toContain("chat.user");
  expect(types.filter((t) => t === "chat.event")).toHaveLength(2);
  const ws = hub.snapshot()[0]!.workspaces[0]!;
  expect(ws).toMatchObject({ workspaceId: dir, name: "proj" });
  const chat = ws.chats[0]!;
  expect(chat.chatId).toBe("main");
  expect(chat.busy).toBe(false);
  expect(chat.items).toEqual([{ type: "user", text: "hello" }, { type: "text", text: "re:lo" }, { type: "done" }]);
});

test("맥에서 보낸 글은 맥 화면에 chat.user로 되돌리지 않는다(이미 그려져 있다)", async () => {
  const { c, sent } = setup();
  await open(c);
  await c.handle({ type: "chat.send", text: "hello" });
  expect(sent.some((m) => m.type === "chat.user")).toBe(false);
});

test("폰이 보낸 글은 맥 화면에도 chat.user(from: phone)로 알린다", async () => {
  const { c, sent, hub } = setup();
  await open(c);
  const connId = hub.snapshot()[0]!.connId;
  await hub.route(connId, { type: "chat.send", text: "from phone" });
  const user = sent.find((m) => m.type === "chat.user");
  expect(user).toMatchObject({ type: "chat.user", text: "from phone", from: "phone" });
  expect(sent.filter((m) => m.type === "chat.event")).toHaveLength(2);
});

test("답을 기다리는 권한 요청이 스냅샷에 있다가 답하면 사라진다", async () => {
  const { c, hub, ask } = setup();
  await open(c);
  const pending = ask("Bash");
  const chat = () => hub.snapshot()[0]!.workspaces[0]!.chats[0]!;
  expect(chat().pending).toHaveLength(1);
  expect(chat().pending[0]).toMatchObject({ tool: "Bash", input: { cmd: "ls" } });
  const id = chat().pending[0]!.id;
  const connId = hub.snapshot()[0]!.connId;
  await hub.route(connId, { type: "permission.answer", id, allow: true });
  expect(await pending).toEqual({ allow: true });
  expect(chat().pending).toHaveLength(0);
});

test("이어 연 채팅의 지난 대화(chat.transcript)가 스냅샷에 들어간다", async () => {
  const { c, hub } = setup();
  const dir = path.join(tmp, "proj");
  await mkdir(dir, { recursive: true });
  (c as unknown as { deps: ConnectionDeps }).deps.history = {
    list: async () => [],
    read: async () => ({ items: [{ type: "user", text: "old" }, { type: "text", text: "older" }] }),
  };
  await c.handle({ type: "workspace.open", dir });
  await c.handle({ type: "chat.open", harness: "claude", resume: "s1" });
  expect(hub.snapshot()[0]!.workspaces[0]!.chats[0]!.items).toEqual([{ type: "user", text: "old" }, { type: "text", text: "older" }]);
});

test("채팅을 닫으면 스냅샷에서 빠진다", async () => {
  const { c, hub } = setup();
  await open(c);
  await c.handle({ type: "chat.close" });
  expect(hub.snapshot()[0]!.workspaces[0]!.chats).toEqual([]);
});

test("phone.pair는 서비스가 만든 링크를 phone.pair로 답한다", async () => {
  const { c, sent } = setup();
  (c as unknown as { deps: ConnectionDeps }).deps.phone = { pair: async () => ({ link: "gaon://pair?x", expiresAt: 5 }) };
  await c.handle({ type: "phone.pair" });
  expect(sent.find((m) => m.type === "phone.pair")).toEqual({ type: "phone.pair", link: "gaon://pair?x", expiresAt: 5 });
});

test("폰 서비스가 없으면 phone.pair는 에러로 답한다", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "phone.pair" });
  expect(sent.find((m) => m.type === "error")).toMatchObject({ message: "폰 연결을 쓸 수 없습니다" });
});

test("폰이 chat.open으로 연 새 채팅이 스냅샷과 chat.ready 이벤트에 나오고, chat.close로 사라진다", async () => {
  const { c, hub, events } = setup();
  const dir = await open(c);
  const connId = hub.snapshot()[0]!.connId;
  await hub.route(connId, { type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c2" });
  expect(events.some((e) => e.msg.type === "chat.ready" && e.msg.chatId === "c2")).toBe(true);
  expect(hub.snapshot()[0]!.workspaces[0]!.chats.map((x) => x.chatId)).toEqual(["main", "c2"]);
  await hub.route(connId, { type: "chat.close", workspaceId: dir, chatId: "c2" });
  expect(hub.snapshot()[0]!.workspaces[0]!.chats.map((x) => x.chatId)).toEqual(["main"]);
});

test("phone.pair의 terminal 옵션이 서비스로 전달된다", async () => {
  const { c, sent } = setup();
  const got: unknown[] = [];
  (c as unknown as { deps: ConnectionDeps }).deps.phone = { pair: async (o) => (got.push(o), { link: "gaon://pair?x", expiresAt: 5 }) };
  await c.handle({ type: "phone.pair", terminal: true });
  await c.handle({ type: "phone.pair" });
  expect(got).toEqual([{ terminal: true }, { terminal: false }]);
  expect(sent.filter((m) => m.type === "phone.pair")).toHaveLength(2);
});

test("봇: 허락한 사용자의 글이 실제 Connection 채팅으로 가고(가짜 하네스), 그 답이 봇 채널로 돌아온다", async () => {
  const { c, hub, sent } = setup();
  await open(c);
  const replies: string[] = [];
  const batches = [[{ user: "me", text: "안녕" }]];
  const relay = new BotRelay(hub, { poll: async () => batches.shift() ?? [], send: async (t) => void replies.push(t) }, "me");
  await relay.tick();
  expect(replies).toEqual(["re:안녕"]);
  expect(sent.some((m) => m.type === "chat.user" && m.from === "phone")).toBe(true);
});

test("bot.* 메시지: 서비스가 없으면 거부, 있으면 처리 뒤 상태(bots)를 보낸다", async () => {
  const sent: ServerMsg[] = [];
  const calls: string[] = [];
  const base: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => { throw new Error("미사용"); } },
    startGateway: async () => { throw new Error("미사용"); },
  };
  const without = new Connection((m) => sent.push(m), base);
  await without.handle({ type: "bot.status" });
  expect(sent.at(-1)).toEqual({ type: "error", message: "봇 연결을 쓸 수 없습니다" });
  const list = [{ platform: "telegram" as const, running: true, hasToken: true, channel: "42", allowUser: "7" }];
  const withBots = new Connection((m) => sent.push(m), {
    ...base,
    bots: {
      setToken: async (p, v) => void calls.push(`token ${p} ${v}`),
      start: async (p, o) => void calls.push(`start ${p} ${o.channel} ${o.allowUser}`),
      stop: (p) => void calls.push(`stop ${p}`),
      status: async () => list,
      close: () => {},
    },
  });
  await withBots.handle({ type: "bot.token", platform: "telegram", value: "T" });
  await withBots.handle({ type: "bot.start", platform: "telegram", channel: "42", allowUser: "7" });
  await withBots.handle({ type: "bot.stop", platform: "slack" });
  await withBots.handle({ type: "bot.status" });
  expect(calls).toEqual(["token telegram T", "start telegram 42 7", "stop slack"]);
  expect(sent.filter((m) => m.type === "bots")).toHaveLength(4);
  expect(sent.at(-1)).toEqual({ type: "bots", list });
});

const phoneStub = () => {
  const revoked: string[] = [];
  const subs = new Set<Parameters<PhoneService["subscribe"]>[0]>();
  const list = [{ id: "d1", name: "내 폰", terminal: false, online: true }];
  const phone = {
    pair: async () => ({ link: "gaon://pair?x", expiresAt: 5, pairId: "p1" }),
    devices: () => list,
    revoke: async (id: string) => void revoked.push(id),
    subscribe: (fn: Parameters<PhoneService["subscribe"]>[0]) => (subs.add(fn), () => void subs.delete(fn)),
  };
  return { phone, revoked, subs, list };
};

test("phone.list는 목록을 답하고 이후 변화를 한 번씩만 알리며, 창을 닫으면 구독을 끊는다", async () => {
  const { c, sent } = setup();
  const { phone, subs, list } = phoneStub();
  (c as unknown as { deps: ConnectionDeps }).deps.phone = phone;
  await c.handle({ type: "phone.list" });
  await c.handle({ type: "phone.list" });
  expect(subs.size).toBe(1);
  for (const fn of subs) fn({ pairId: "p1", name: "내 폰" });
  expect(sent.filter((m) => m.type === "phone.devices")).toEqual([
    { type: "phone.devices", list },
    { type: "phone.devices", list },
    { type: "phone.devices", list, paired: { pairId: "p1", name: "내 폰" } },
  ]);
  await c.close();
  expect(subs.size).toBe(0);
});

test("phone.revoke는 맥에서만, 문자열 id만 받는다", async () => {
  const { c, sent, hub } = setup();
  const { phone, revoked, subs } = phoneStub();
  (c as unknown as { deps: ConnectionDeps }).deps.phone = phone;
  await c.handle({ type: "phone.revoke", id: "d1" });
  expect(revoked).toEqual(["d1"]);
  for (const id of [undefined, "", 3, { a: 1 }]) await c.handle({ type: "phone.revoke", id } as never);
  expect(sent.filter((m) => m.type === "error")).toHaveLength(4);
  // hub를 거치든 직접 오든 폰의 요청은 막는다.
  const connId = hub.snapshot()[0]!.connId;
  for (const msg of [{ type: "phone.revoke", id: "d1" }, { type: "phone.list" }, { type: "phone.pair", terminal: true }] as const) {
    await expect(hub.route(connId, msg)).rejects.toThrow("폰에서 쓸 수 없는 명령");
    await c.handle(msg, "phone");
  }
  expect(revoked).toEqual(["d1"]);
  expect(subs.size).toBe(0);
  expect(sent.some((m) => m.type === "phone.pair" || m.type === "phone.devices")).toBe(false);
});

test("phone.pair의 terminal은 true일 때만 켜진다", async () => {
  const { c } = setup();
  const got: unknown[] = [];
  (c as unknown as { deps: ConnectionDeps }).deps.phone = { pair: async (o) => (got.push(o), { link: "gaon://pair?x", expiresAt: 5 }) };
  await c.handle({ type: "phone.pair", terminal: "false" } as never);
  expect(got).toEqual([{ terminal: false }]);
});

const chatOf = (hub: Hub, i = 0) => hub.snapshot()[0]!.workspaces[0]!.chats[i]!;

test("스냅샷의 채팅 이름은 첫 메시지의 첫 줄이고, 맥에서 붙인 이름이 있으면 그것이다", async () => {
  const { c, hub, events, sent } = setup();
  const dir = await open(c);
  expect(chatOf(hub).title).toBeUndefined();
  expect(chatOf(hub).updatedAt).toBeUndefined();
  const before = Date.now();
  await c.handle({ type: "chat.send", text: `\n  ${"가".repeat(50)}\n둘째 줄` });
  await c.handle({ type: "chat.send", text: "다음 말" });
  expect(chatOf(hub).title).toBe(`${"가".repeat(40)}…`);
  expect(chatOf(hub).updatedAt).toBeGreaterThanOrEqual(before);
  await c.handle({ type: "chat.title", workspaceId: dir, chatId: "main", title: " 로그인 고치기 " });
  expect(chatOf(hub).title).toBe("로그인 고치기");
  await c.handle({ type: "chat.title", workspaceId: dir, chatId: "main", title: "" });
  expect(chatOf(hub).title).toBe(`${"가".repeat(40)}…`);
  expect(events.flatMap((e) => (e.msg.type === "chat.title" ? [e.msg.title] : []))).toEqual(["로그인 고치기", `${"가".repeat(40)}…`]);
  // 맥 화면에는 되돌리지 않는다.
  expect(sent.some((m) => m.type === "chat.title")).toBe(false);
});

test("chat.title은 모양이 틀리거나 폰에서 오면 거부하고, 길면 자르고, 없는 채팅은 무시한다", async () => {
  const { c, hub, sent } = setup();
  const dir = await open(c);
  await c.handle({ type: "chat.title", workspaceId: dir, chatId: "main", title: { a: 1 } } as never);
  await c.handle({ type: "chat.title", workspaceId: dir, chatId: "main", title: "폰" }, "phone");
  expect(sent.filter((m) => m.type === "error")).toHaveLength(2);
  expect(chatOf(hub).title).toBeUndefined();
  await c.handle({ type: "chat.title", workspaceId: dir, chatId: "없음", title: "x" });
  await c.handle({ type: "chat.title", workspaceId: dir, chatId: "main", title: "x".repeat(1000) });
  expect(chatOf(hub).title).toHaveLength(200);
});

test("이어 연 대화는 이름은 있지만 마지막 시각은 모른다고 둔다", async () => {
  const { c, hub } = setup();
  const dir = path.join(tmp, "proj");
  await mkdir(dir, { recursive: true });
  (c as unknown as { deps: ConnectionDeps }).deps.history = { list: async () => [], read: async () => ({ items: [{ type: "user", text: "예전 질문" }] }) };
  await c.handle({ type: "workspace.open", dir });
  await c.handle({ type: "chat.open", harness: "claude", resume: "s1" });
  expect(chatOf(hub).title).toBe("예전 질문");
  expect(chatOf(hub).updatedAt).toBeUndefined();
});

test("권한 요청은 어디서 답하든 양쪽에 끝났다고 한 번 알리고, 없는 id에는 알리지 않는다", async () => {
  const { c, hub, sent, events, ask } = setup();
  const dir = await open(c);
  const answered = ask("Bash");
  const id = chatOf(hub).pending[0]!.id;
  await c.handle({ type: "permission.answer", id, allow: false });
  expect(await answered).toEqual({ allow: false });
  await c.handle({ type: "permission.answer", id, allow: true });
  const done = { type: "permission.done", workspaceId: dir, chatId: "main", id } as const;
  expect(sent.filter((m) => m.type === "permission.done")).toEqual([done]);
  expect(events.filter((e) => e.msg.type === "permission.done").map((e) => e.msg)).toEqual([done]);
});

test("채팅을 닫으면 기다리던 권한을 거절해 알리고, 닫힘은 폰에만 알린다", async () => {
  const { c, hub, sent, events, ask } = setup();
  await open(c);
  const pending = ask("Bash");
  await c.handle({ type: "chat.close" });
  expect(await pending).toEqual({ allow: false });
  expect(events.map((e) => e.msg.type).slice(-2)).toEqual(["permission.done", "chat.closed"]);
  expect(sent.some((m) => m.type === "chat.closed")).toBe(false);
  expect(hub.snapshot()[0]!.workspaces[0]!.chats).toEqual([]);
});

test("폰이 물은 사용량은 서버가 아는 값만 폰에 오고, 모르면 아무것도 보내지 않는다", async () => {
  const { c, hub, events } = setup();
  const deps = (c as unknown as { deps: ConnectionDeps }).deps;
  const connId = hub.snapshot()[0]!.connId;
  deps.usage = async () => null;
  await hub.route(connId, { type: "usage.get" });
  expect(events).toEqual([]);
  deps.usage = async () => ({ fiveHour: 12, resets: { fiveHour: 5 } });
  await hub.route(connId, { type: "usage.get" });
  expect(events.map((e) => e.msg)).toEqual([{ type: "usage", claude: { fiveHour: 12, resets: { fiveHour: 5 } } }]);
});

test("변경 보기 허용은 맥에서만 바꾸고, 모양이 틀리면 거부한다", async () => {
  const { c, sent, hub } = setup();
  const got: unknown[] = [];
  (c as unknown as { deps: ConnectionDeps }).deps.phone = { ...phoneStub().phone, allowChanges: async (id, allow) => void got.push([id, allow]) };
  await c.handle({ type: "phone.changes", id: "d1", allow: true });
  await c.handle({ type: "phone.changes", id: "d1", allow: false });
  expect(got).toEqual([["d1", true], ["d1", false]]);
  for (const m of [{ id: "d1" }, { id: "d1", allow: "true" }, { id: "", allow: true }, { id: 3, allow: true }]) await c.handle({ type: "phone.changes", ...m } as never);
  expect(sent.filter((m) => m.type === "error")).toHaveLength(4);
  const msg = { type: "phone.changes", id: "d1", allow: true } as const;
  await expect(hub.route(hub.snapshot()[0]!.connId, msg, { changes: true, terminal: true })).rejects.toThrow("폰에서 쓸 수 없는 명령");
  await c.handle(msg, "phone");
  expect(got).toHaveLength(2);
});

test("바뀐 파일과 diff는 허용한 폰에만 가고 맥 화면에는 가지 않는다. 목록에 없는 파일은 그 폰에 이유를 알린다", async () => {
  const { c, sent, hub } = setup();
  const dir = await open(c);
  execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
  await writeFile(path.join(dir, "a.txt"), "안녕\n");
  await writeFile(path.join(dir, ".gitignore"), ".env\n");
  await writeFile(path.join(dir, ".env"), "비밀");
  const on: ServerMsg[] = [];
  const off: ServerMsg[] = [];
  hub.subscribe((e) => on.push(e.msg), { changes: true });
  hub.subscribe((e) => off.push(e.msg), { terminal: true });
  const connId = hub.snapshot()[0]!.connId;
  const ask = (m: Record<string, unknown>, allow = { changes: true }) => hub.route(connId, { workspaceId: dir, ...m } as never, allow);
  await ask({ type: "changes.list" });
  expect(on.at(-1)).toMatchObject({ type: "changes", workspaceId: dir, repo: true, files: [{ path: ".gitignore", xy: "??" }, { path: "a.txt", xy: "??" }] });
  await ask({ type: "changes.diff", path: "a.txt" });
  expect(on.at(-1)).toMatchObject({ type: "changes.diff", path: "a.txt", diff: { added: 1 } });
  const n = sent.length;
  for (const p of [".env", "../x", path.join(dir, "a.txt")]) await expect(ask({ type: "changes.diff", path: p })).rejects.toThrow("바뀐 파일 목록에 없는 파일입니다");
  await expect(ask({ type: "changes.list", workspaceId: "/etc" })).rejects.toThrow();
  expect(sent.length).toBe(n);
  expect([...off, ...sent].some((m) => m.type === "changes" || m.type === "changes.diff")).toBe(false);
});

test("worktree 채팅의 변경은 채팅 id로만 고르고, 그 worktree에서 바뀐 파일만 읽는다", async () => {
  const { c, hub } = setup();
  const deps = (c as unknown as { deps: ConnectionDeps }).deps;
  deps.worktreeRoot = path.join(tmp, "wt");
  const dir = await open(c);
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "ignore" });
  git("init");
  await writeFile(path.join(dir, "a.txt"), "1\n");
  git("add", ".");
  git("commit", "-m", "init");
  await writeFile(path.join(dir, "main-only.txt"), "본래 폴더의 변경\n");
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "w1", worktree: "one" });
  const wt = path.join(tmp, "wt", "proj", "one");
  await writeFile(path.join(wt, "a.txt"), "worktree에서 고침\n");
  const on: ServerMsg[] = [];
  const off: ServerMsg[] = [];
  hub.subscribe((e) => on.push(e.msg), { changes: true });
  hub.subscribe((e) => off.push(e.msg));
  const { connId, workspaces } = hub.snapshot()[0]!;
  expect(workspaces[0]!.chats.map((x) => [x.chatId, x.worktree])).toEqual([["main", undefined], ["w1", true]]);
  // 폰에는 폴더 경로를 알리지 않는다.
  expect(JSON.stringify(workspaces)).not.toContain(wt);
  const ask = (m: Record<string, unknown>, allow = { changes: true }) => hub.route(connId, { workspaceId: dir, ...m } as never, allow);
  await ask({ type: "changes.list", chatId: "w1" });
  expect(on.at(-1)).toMatchObject({ type: "changes", chatId: "w1", branch: "gaon/one", files: [{ path: "a.txt", xy: " M" }] });
  await ask({ type: "changes.diff", chatId: "w1", path: "a.txt" });
  expect(on.at(-1)).toMatchObject({ type: "changes.diff", chatId: "w1", path: "a.txt", diff: { added: 1, removed: 1 } });
  // 서로의 파일은 읽지 못한다.
  await expect(ask({ type: "changes.diff", chatId: "w1", path: "main-only.txt" })).rejects.toThrow("목록에 없는");
  await expect(ask({ type: "changes.diff", path: "a.txt" })).rejects.toThrow("목록에 없는");
  for (const chatId of ["없음", wt, "../one"]) await expect(ask({ type: "changes.list", chatId })).rejects.toThrow("채팅이 열려 있지 않습니다");
  await expect(ask({ type: "changes.list", chatId: "w1" }, { changes: false })).rejects.toThrow("폰에서 쓸 수 없는 명령");
  expect(off.some((m) => m.type === "changes" || m.type === "changes.diff")).toBe(false);
});
