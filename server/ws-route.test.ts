import { afterEach, expect, test } from "bun:test";
import WebSocket from "ws";
import type { ClientMsg, ServerMsg } from "../shared/protocol";
import { startServer } from "./index";

const TOKEN = "t";
let closer: (() => Promise<void>) | undefined;
afterEach(async () => {
  await closer?.();
  closer = undefined;
});

function fake() {
  const got: ClientMsg[] = [];
  const state = { closed: 0 };
  return {
    got,
    state,
    make: (send: (m: ServerMsg) => void) => ({
      start: () => send({ type: "chat.ready", workspaceId: "w", chatId: "main" }),
      handle: async (m: ClientMsg) => void got.push(m),
      close: async () => void state.closed++,
    }),
  };
}

test("WS 메시지는 연결 핸들러로 전달되고 시작 시 start가 호출된다", async () => {
  const f = fake();
  const s = await startServer({ port: 0, localToken: TOKEN, makeConnection: f.make });
  closer = s.close;
  const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws?token=${TOKEN}`);
  const msgs: ServerMsg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(String(d))));
  await new Promise((r) => ws.once("open", r));
  ws.send(JSON.stringify({ type: "chat.send", text: "hi" }));
  await Bun.sleep(100);
  expect(msgs.map((m) => m.type)).toEqual(["hello", "chat.ready"]);
  expect(f.got).toEqual([{ type: "chat.send", text: "hi" }]);
  ws.close();
  await Bun.sleep(100);
  expect(f.state.closed).toBe(1);
});

test("JSON이 아니거나 type이 없는 메시지는 무시하고 연결을 유지한다", async () => {
  const f = fake();
  const s = await startServer({ port: 0, localToken: TOKEN, makeConnection: f.make });
  closer = s.close;
  const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws?token=${TOKEN}`);
  await new Promise((r) => ws.once("open", r));
  ws.send("not json");
  ws.send(JSON.stringify({ nope: 1 }));
  ws.send(JSON.stringify({ type: "ping" }));
  await Bun.sleep(100);
  expect(f.got).toEqual([{ type: "ping" }]);
  ws.close();
});

test("잘못된 토큰이면 연결 핸들러를 만들지 않는다", async () => {
  let made = 0;
  const s = await startServer({ port: 0, localToken: TOKEN, makeConnection: (send) => (made++, fake().make(send)) });
  closer = s.close;
  const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws?token=bad`);
  await new Promise((r) => ws.once("close", r));
  expect(made).toBe(0);
});
