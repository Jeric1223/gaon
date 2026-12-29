import { expect, test } from "bun:test";
import type { ClientMsg, PhoneWorkspace, ServerMsg } from "../../shared/protocol";
import { Hub } from "./hub";

const member = () => {
  const handled: Array<{ msg: ClientMsg; origin?: string }> = [];
  const workspaces: PhoneWorkspace[] = [{ workspaceId: "/w", name: "w", chats: [] }];
  return {
    handled,
    m: {
      snapshot: () => workspaces,
      handle: async (msg: ClientMsg, origin?: "phone") => void handled.push({ msg, origin }),
    },
  };
};

test("등록한 Connection마다 다른 id를 받고, 등록 해제하면 스냅샷에서 빠진다", () => {
  const hub = new Hub();
  const a = hub.register(member().m);
  const b = hub.register(member().m);
  expect(a.id).not.toBe(b.id);
  expect(hub.snapshot().map((c) => c.connId)).toEqual([a.id, b.id]);
  a.unregister();
  expect(hub.snapshot().map((c) => c.connId)).toEqual([b.id]);
});

test("폰에 알리는 메시지 종류만 구독자에게 간다", () => {
  const hub = new Hub();
  const got: Array<{ connId: string; msg: ServerMsg }> = [];
  hub.subscribe((e) => got.push(e));
  const { id } = hub.register(member().m);
  hub.emit(id, { type: "chat.event", workspaceId: "/w", chatId: "main", event: { type: "text", text: "hi" } });
  hub.emit(id, { type: "term.data", termId: "t", data: "secret shell output" });
  hub.emit(id, { type: "file.view", workspaceId: "/w", path: "a", error: "x" });
  expect(got.map((e) => e.msg.type)).toEqual(["chat.event"]);
  expect(got[0]!.connId).toBe(id);
});

test("구독 해제하면 더 받지 않는다", () => {
  const hub = new Hub();
  const got: ServerMsg[] = [];
  const off = hub.subscribe((e) => got.push(e.msg));
  const { id } = hub.register(member().m);
  off();
  hub.emit(id, { type: "chat.ready", workspaceId: "/w", chatId: "main" });
  expect(got).toEqual([]);
});

test("폰 명령은 채팅 관련(send·interrupt·permission.answer·open·close)만 Connection에 전달되고 origin이 phone이다", async () => {
  const hub = new Hub();
  const { m, handled } = member();
  const { id } = hub.register(m);
  await hub.route(id, { type: "chat.send", text: "hi", workspaceId: "/w", chatId: "main" });
  await hub.route(id, { type: "chat.interrupt" });
  await hub.route(id, { type: "permission.answer", id: "p1", allow: true });
  await hub.route(id, { type: "chat.open", harness: "claude", workspaceId: "/w", chatId: "c2" });
  await hub.route(id, { type: "chat.close", workspaceId: "/w", chatId: "c2" });
  expect(handled.map((h) => h.msg.type)).toEqual(["chat.send", "chat.interrupt", "permission.answer", "chat.open", "chat.close"]);
  expect(handled.every((h) => h.origin === "phone")).toBe(true);
});

test("터미널·팩·파일·워크스페이스 명령은 폰에서 거부한다", async () => {
  const hub = new Hub();
  const { m, handled } = member();
  const { id } = hub.register(m);
  const blocked: ClientMsg[] = [
    { type: "term.open", termId: "t", workspaceId: "/w", cols: 80, rows: 24 },
    { type: "term.input", termId: "t", data: "rm -rf ~\n" },
    { type: "pack.detach", workspaceId: "/w", packId: "p" },
    { type: "workspace.open", dir: "/" },
    { type: "approval.approve", id: "a", nonce: "n" },
    { type: "secret.set", name: "k", value: "v" },
    { type: "phone.pair" },
    { type: "phone.list" },
    { type: "phone.revoke", id: "d" },
  ];
  for (const msg of blocked) await expect(hub.route(id, msg)).rejects.toThrow("폰에서 쓸 수 없는 명령");
  expect(handled).toEqual([]);
});

test("없는 connId로 보내면 거부한다", async () => {
  const hub = new Hub();
  await expect(hub.route("nope", { type: "chat.interrupt" })).rejects.toThrow("연결을 찾을 수 없습니다");
});

const TERM_MSGS: ClientMsg[] = [
  { type: "term.open", termId: "t", workspaceId: "/w", cols: 80, rows: 24 },
  { type: "term.input", termId: "t", data: "ls\n" },
  { type: "term.resize", termId: "t", cols: 100, rows: 30 },
  { type: "term.close", termId: "t" },
];

test("터미널을 허용한 기기만 term.* 명령을 보낼 수 있다", async () => {
  const hub = new Hub();
  const { m, handled } = member();
  const { id } = hub.register(m);
  for (const msg of TERM_MSGS) await expect(hub.route(id, msg)).rejects.toThrow("폰에서 쓸 수 없는 명령");
  for (const msg of TERM_MSGS) await hub.route(id, msg, { terminal: true });
  expect(handled.map((h) => h.msg.type)).toEqual(TERM_MSGS.map((t) => t.type));
  // 터미널을 허용해도 파일·팩·워크스페이스는 여전히 막힌다.
  await expect(hub.route(id, { type: "workspace.open", dir: "/" }, { terminal: true })).rejects.toThrow("폰에서 쓸 수 없는 명령");
});

test("터미널 출력(term.data/exit)은 터미널을 허용한 구독자에게만 간다", () => {
  const hub = new Hub();
  const plain: ServerMsg[] = [];
  const term: ServerMsg[] = [];
  hub.subscribe((e) => plain.push(e.msg));
  hub.subscribe((e) => term.push(e.msg), { terminal: true });
  const { id } = hub.register(member().m);
  hub.emit(id, { type: "term.data", termId: "t", data: "out" });
  hub.emit(id, { type: "term.exit", termId: "t" });
  hub.emit(id, { type: "chat.ready", workspaceId: "/w", chatId: "main" });
  expect(plain.map((m) => m.type)).toEqual(["chat.ready"]);
  expect(term.map((m) => m.type)).toEqual(["term.data", "term.exit", "chat.ready"]);
});

test("연결된 폰 목록(phone.devices)과 링크(phone.pair)는 폰으로 보내지 않는다", () => {
  const hub = new Hub();
  const got: ServerMsg[] = [];
  hub.subscribe((e) => got.push(e.msg), { terminal: true });
  const { id } = hub.register(member().m);
  hub.emit(id, { type: "phone.devices", list: [{ id: "d", name: "폰", terminal: false, online: true }] });
  hub.emit(id, { type: "phone.pair", link: "gaon://pair?x", expiresAt: 1 });
  expect(got).toEqual([]);
});

test("채팅 이름·닫힘·권한 끝남·사용량은 폰에 알리고, 폰은 사용량을 물을 수 있지만 이름은 못 바꾼다", async () => {
  const hub = new Hub();
  const got: string[] = [];
  hub.subscribe((e) => got.push(e.msg.type));
  const { m, handled } = member();
  const { id } = hub.register(m);
  hub.emit(id, { type: "chat.title", workspaceId: "/w", chatId: "main", title: "이름" });
  hub.emit(id, { type: "chat.closed", workspaceId: "/w", chatId: "main" });
  hub.emit(id, { type: "permission.done", workspaceId: "/w", chatId: "main", id: "p" });
  hub.emit(id, { type: "usage", claude: { weekly: 3 } });
  hub.emit(id, { type: "accounts", active: null, list: [{ name: "회사", dir: "/d" }] });
  expect(got).toEqual(["chat.title", "chat.closed", "permission.done", "usage"]);
  await hub.route(id, { type: "usage.get" });
  await expect(hub.route(id, { type: "chat.title", workspaceId: "/w", chatId: "main", title: "x" })).rejects.toThrow("폰에서 쓸 수 없는 명령");
  expect(handled.map((h) => h.msg.type)).toEqual(["usage.get"]);
});

test("goal.refine: 원격 제어를 허용한 폰만 보내고, 답은 부탁한 폰에만 간다", async () => {
  const hub = new Hub();
  const { id } = hub.register({ snapshot: () => [], handle: async () => {} });
  const mine = { control: true };
  const got: string[] = [];
  hub.subscribe(() => got.push("mine"), mine);
  hub.subscribe(() => got.push("other"), { control: true });
  const ask = { type: "goal.refine", workspaceId: "/w", id: "r1", text: "할 일" } as const;
  await expect(hub.route(id, ask)).rejects.toThrow("폰에서 쓸 수 없는 명령");
  await hub.route(id, ask, mine);
  hub.emit(id, { type: "goal.refine", workspaceId: "/w", id: "r1", text: "다듬음" });
  // 맥 화면이 부탁한 답은 어느 폰에도 가지 않는다.
  hub.emit(id, { type: "goal.refine", workspaceId: "/w", id: "mac", text: "x" });
  expect(got).toEqual(["mine"]);
});

test("단계 대화는 폰에 보내지 않고, 단계의 권한 요청은 원래 채팅의 요청으로 간다", () => {
  const hub = new Hub();
  const got: ServerMsg[] = [];
  hub.subscribe((e) => got.push(e.msg), { control: true, terminal: true, changes: true });
  const { id } = hub.register(member().m);
  const head = { workspaceId: "/w", goalId: "g", run: 0 };
  hub.emit(id, { type: "relay.item", chatId: "main", ...head, item: { type: "text", text: "단계 글" } });
  hub.emit(id, { type: "relay.log", ...head, items: [] });
  expect(got).toEqual([]);
  hub.emit(id, { type: "permission.request", workspaceId: "/w", chatId: "main", id: "p", tool: "Bash", input: { command: "ls" }, stage: "계획" });
  expect(got).toMatchObject([{ type: "permission.request", chatId: "main", stage: "계획" }]);
});
