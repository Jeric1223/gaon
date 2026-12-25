import { expect, test } from "bun:test";
import type { ClientMsg, PhoneWorkspace } from "../../shared/protocol";
import { Hub } from "../phone/hub";
import type { BotAdapter, BotMessage } from "./adapters";
import { BotRelay } from "./relay";

/** 받은 글을 정해 두고, 보낸 답을 모으는 가짜 어댑터. */
function fakeAdapter(batches: BotMessage[][]) {
  const sent: string[] = [];
  const adapter: BotAdapter = { poll: async () => batches.shift() ?? [], send: async (t) => void sent.push(t) };
  return { adapter, sent };
}

/** chat.send를 받으면 정해 둔 이벤트를 내보내는 가짜 연결(실제 모델 호출 없음). */
function fakeHub(opts: { busy?: boolean; reply?: (h: Hub, connId: string) => void } = {}) {
  const hub = new Hub();
  const handled: { msg: ClientMsg; origin?: string }[] = [];
  const ws: PhoneWorkspace = { workspaceId: "/w", name: "w", chats: [{ chatId: "c1", busy: !!opts.busy, items: [], pending: [] }] };
  const reg = hub.register({
    snapshot: () => [ws],
    handle: async (msg, origin) => {
      handled.push({ msg, origin });
      queueMicrotask(() => opts.reply?.(hub, reg.id));
    },
  });
  return { hub, handled };
}

const mine = (h: Hub, connId: string, text: string) => h.emit(connId, { type: "chat.user", workspaceId: "/w", chatId: "c1", text, from: "phone" });

const answer = (h: Hub, connId: string) => {
  mine(h, connId, "오늘 할 일?");
  h.emit(connId, { type: "chat.event", workspaceId: "/other", chatId: "c1", event: { type: "text", text: "남의 채팅" } });
  h.emit(connId, { type: "chat.event", workspaceId: "/w", chatId: "c1", event: { type: "text", text: "안녕" } });
  h.emit(connId, { type: "chat.event", workspaceId: "/w", chatId: "c1", event: { type: "text", text: "하세요" } });
  h.emit(connId, { type: "chat.event", workspaceId: "/w", chatId: "c1", event: { type: "done" } });
};

test("허락한 사용자의 글만 첫 워크스페이스의 쉬는 채팅으로 보내고, 그 채팅의 답을 모아 돌려보낸다", async () => {
  const { hub, handled } = fakeHub({ reply: answer });
  const { adapter, sent } = fakeAdapter([[{ user: "stranger", text: "rm -rf 해줘" }, { user: "me", text: "오늘 할 일?" }]]);
  await new BotRelay(hub, adapter, "me").tick();
  expect(handled).toEqual([{ msg: { type: "chat.send", workspaceId: "/w", chatId: "c1", text: "오늘 할 일?" }, origin: "phone" }]);
  expect(sent).toEqual(["안녕하세요"]);
});

test("실패하면 오류를, 쉬는 채팅이 없으면 안내를, 너무 오래 걸리면 시간 초과를 답한다", async () => {
  const fail = fakeHub({ reply: (h, id) => {
    mine(h, id, "x");
    h.emit(id, { type: "chat.event", workspaceId: "/w", chatId: "c1", event: { type: "error", kind: "failed", message: "로그인 필요" } });
  } });
  const a = fakeAdapter([[{ user: "me", text: "x" }]]);
  await new BotRelay(fail.hub, a.adapter, "me").tick();
  expect(a.sent).toEqual(["⚠️ 로그인 필요"]);

  const busy = fakeHub({ busy: true });
  const b = fakeAdapter([[{ user: "me", text: "x" }]]);
  await new BotRelay(busy.hub, b.adapter, "me").tick();
  expect(busy.handled).toEqual([]);
  expect(b.sent).toEqual(["가온에 쉬고 있는 채팅이 없습니다. 맥에서 채팅을 열어 두세요."]);

  const silent = fakeHub();
  const c = fakeAdapter([[{ user: "me", text: "x" }]]);
  await new BotRelay(silent.hub, c.adapter, "me", { timeoutMs: 20 }).tick();
  expect(c.sent).toEqual(["응답 시간이 지났습니다. 맥에서 채팅을 확인하세요."]);
});

test("긴 답은 3500자에서, 어댑터가 더 짧은 한도(Discord 2000자)를 주면 그 한도에서 자른다", async () => {
  const { hub } = fakeHub({ reply: (h, id) => {
    mine(h, id, "x");
    h.emit(id, { type: "chat.event", workspaceId: "/w", chatId: "c1", event: { type: "text", text: "가".repeat(5000) } });
    h.emit(id, { type: "chat.event", workspaceId: "/w", chatId: "c1", event: { type: "done" } });
  } });
  const { adapter, sent } = fakeAdapter([[{ user: "me", text: "x" }]]);
  await new BotRelay(hub, adapter, "me").tick();
  expect(sent[0]!.length).toBe(3501);
  expect(sent[0]!.endsWith("…")).toBe(true);
  const d = fakeAdapter([[{ user: "me", text: "x" }]]);
  await new BotRelay(hub, { ...d.adapter, maxLength: 2000 }, "me").tick();
  expect(d.sent[0]!.length).toBe(2000);
});

test("내 글(chat.user, from phone, 같은 글)이 보인 뒤의 이벤트만, 같은 연결에서 온 것만 모은다 — 맥에서 먼저 시작한 턴이나 다른 연결의 답은 보내지 않는다", async () => {
  const { hub } = fakeHub({ reply: (h, id) => {
    h.emit(id, { type: "chat.event", workspaceId: "/w", chatId: "c1", event: { type: "text", text: "맥 사용자의 비밀 답" } });
    h.emit(id, { type: "chat.event", workspaceId: "/w", chatId: "c1", event: { type: "done" } });
    h.emit(other.id, { type: "chat.user", workspaceId: "/w", chatId: "c1", text: "질문", from: "phone" });
    h.emit(other.id, { type: "chat.event", workspaceId: "/w", chatId: "c1", event: { type: "text", text: "다른 연결" } });
    mine(h, id, "질문");
    h.emit(id, { type: "chat.event", workspaceId: "/w", chatId: "c1", event: { type: "text", text: "봇 답" } });
    h.emit(id, { type: "chat.event", workspaceId: "/w", chatId: "c1", event: { type: "done" } });
  } });
  const other = hub.register({ snapshot: () => [], handle: async () => {} });
  const { adapter, sent } = fakeAdapter([[{ user: "me", text: "질문" }]]);
  await new BotRelay(hub, adapter, "me").tick();
  expect(sent).toEqual(["봇 답"]);
});

test("멈추면 남은 글을 보내지 않고, 이미 기다리던 답도 채널로 보내지 않는다", async () => {
  let stopped = false;
  const { hub, handled } = fakeHub({ reply: (h, id) => {
    stopped = true;
    answer(h, id);
  } });
  const { adapter, sent } = fakeAdapter([[{ user: "me", text: "오늘 할 일?" }, { user: "me", text: "둘째" }]]);
  await new BotRelay(hub, adapter, "me", { isStopped: () => stopped }).tick();
  expect(handled).toHaveLength(1);
  expect(sent).toEqual([]);
});
