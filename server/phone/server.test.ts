import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";
import type { ClientMsg, ServerMsg } from "../../shared/protocol";
import { DeviceStore } from "../devices/store";
import { Hub } from "./hub";
import { Pairing } from "./pairing";
import { startPhoneServer } from "./server";

let tmp: string;
let closer: (() => Promise<void>) | undefined;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "phone-srv-"));
});
afterEach(async () => {
  await closer?.();
  closer = undefined;
  await rm(tmp, { recursive: true, force: true });
});

async function setup() {
  const hub = new Hub();
  const handled: ClientMsg[] = [];
  const reg = hub.register({
    snapshot: () => [{ workspaceId: "/w", name: "w", chats: [] }],
    handle: async (m) => void handled.push(m),
  });
  const devices = new DeviceStore(tmp);
  const pairing = new Pairing();
  const s = await startPhoneServer({ port: 0, host: "127.0.0.1", hub, devices, pairing });
  closer = s.close;
  const base = `http://127.0.0.1:${s.port}`;
  const pair = (body: unknown) => fetch(`${base}/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { hub, handled, connId: reg.id, devices, pairing, s, base, pair };
}

const connect = async (port: number, key: string) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/phone`, { headers: { authorization: `Bearer ${key}` } });
  const msgs: any[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(String(d))));
  await new Promise((r, j) => (ws.once("open", r), ws.once("error", j)));
  return { ws, msgs };
};

test("티켓으로 페어링하면 기기 키를 받고, 같은 티켓은 다시 못 쓴다", async () => {
  const { pairing, pair, devices } = await setup();
  const { ticket } = pairing.issue();
  const ok = await pair({ ticket, name: "내 아이폰" });
  expect(ok.status).toBe(200);
  const { key } = (await ok.json()) as { key: string };
  expect(devices.verify(key)).toMatchObject({ scope: "phone" });
  expect((await pair({ ticket, name: "x" })).status).toBe(401);
});

test("티켓이나 이름이 없거나 모양이 틀리면 거부한다", async () => {
  const { pairing, pair, base } = await setup();
  const { ticket } = pairing.issue();
  expect((await pair({ name: "x" })).status).toBe(400);
  expect((await pair({ ticket })).status).toBe(400);
  expect((await pair({ ticket: 1, name: "x" })).status).toBe(400);
  const bad = await fetch(`${base}/pair`, { method: "POST", body: "not json" });
  expect(bad.status).toBe(400);
  // 잘못된 요청에 티켓이 소모되지 않는다.
  expect((await pair({ ticket, name: "ok" })).status).toBe(200);
});

test("/pair 외의 HTTP 경로는 404, GET /pair는 405", async () => {
  const { base } = await setup();
  expect((await fetch(`${base}/status`)).status).toBe(404);
  expect((await fetch(`${base}/pair`)).status).toBe(405);
});

test("phone 기기 키 없이는 WS에 못 붙는다(없음·틀림·다른 scope)", async () => {
  const { s, devices } = await setup();
  const status = (await devices.create("s", "status")).key;
  for (const headers of [{}, { authorization: "Bearer nope" }, { authorization: `Bearer ${status}` }]) {
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}/phone`, { headers });
    const code = await new Promise((r) => ws.once("unexpected-response", (_q, res) => r(res.statusCode)));
    expect(code).toBe(401);
  }
});

test("붙으면 스냅샷을 받고, 채팅 이벤트가 phone.event로 온다", async () => {
  const { s, devices, hub, connId } = await setup();
  const { key } = await devices.create("p", "phone");
  const { ws, msgs } = await connect(s.port, key);
  await Bun.sleep(50);
  expect(msgs[0]).toEqual({ type: "phone.snapshot", conns: [{ connId, workspaces: [{ workspaceId: "/w", name: "w", chats: [] }] }], terminal: false });
  hub.emit(connId, { type: "chat.event", workspaceId: "/w", chatId: "main", event: { type: "text", text: "hi" } });
  hub.emit(connId, { type: "term.data", termId: "t", data: "secret" });
  await Bun.sleep(50);
  expect(msgs.slice(1)).toEqual([
    { type: "phone.event", connId, msg: { type: "chat.event", workspaceId: "/w", chatId: "main", event: { type: "text", text: "hi" } }, at: expect.any(Number) },
  ]);
  ws.close();
});

test("phone.sync는 스냅샷을 다시 보낸다", async () => {
  const { s, devices } = await setup();
  const { key } = await devices.create("p", "phone");
  const { ws, msgs } = await connect(s.port, key);
  ws.send(JSON.stringify({ type: "phone.sync" }));
  await Bun.sleep(50);
  expect(msgs.filter((m) => m.type === "phone.snapshot")).toHaveLength(2);
  ws.close();
});

test("phone.cmd는 hub 화이트리스트를 거쳐 Connection으로 가고, 금지 명령은 phone.error를 받는다", async () => {
  const { s, devices, handled, connId } = await setup();
  const { key } = await devices.create("p", "phone");
  const { ws, msgs } = await connect(s.port, key);
  ws.send(JSON.stringify({ type: "phone.cmd", connId, msg: { type: "chat.send", text: "yo" } }));
  ws.send(JSON.stringify({ type: "phone.cmd", connId, msg: { type: "term.input", termId: "t", data: "ls\n" } }));
  ws.send("garbage");
  await Bun.sleep(80);
  expect(handled).toEqual([{ type: "chat.send", text: "yo" }]);
  expect(msgs.filter((m) => m.type === "phone.error").map((m) => m.message)).toEqual(["폰에서 쓸 수 없는 명령: term.input"]);
  ws.close();
});

test("기기를 폐기하면 새 연결을 거부한다", async () => {
  const { s, devices } = await setup();
  const { id, key } = await devices.create("p", "phone");
  await devices.revoke(id);
  const ws = new WebSocket(`ws://127.0.0.1:${s.port}/phone`, { headers: { authorization: `Bearer ${key}` } });
  expect(await new Promise((r) => ws.once("unexpected-response", (_q, res) => r(res.statusCode)))).toBe(401);
});

test("터미널 허용 티켓으로 페어링한 기기는 phone-term scope, 아니면 phone이다", async () => {
  const { pairing, pair, devices } = await setup();
  const a = (await (await pair({ ticket: pairing.issue().ticket, name: "a" })).json()) as { key: string };
  const b = (await (await pair({ ticket: pairing.issue({ terminal: true }).ticket, name: "b" })).json()) as { key: string };
  expect(devices.verify(a.key)?.scope).toBe("phone");
  expect(devices.verify(b.key)?.scope).toBe("phone-term");
});

test("스냅샷에 터미널 허용 여부가 실리고, phone-term 기기만 term 명령·출력을 쓴다", async () => {
  const { s, devices, handled, connId, hub } = await setup();
  const plainKey = (await devices.create("p", "phone")).key;
  const termKey = (await devices.create("t", "phone-term")).key;
  const plain = await connect(s.port, plainKey);
  const term = await connect(s.port, termKey);
  await Bun.sleep(50);
  expect(plain.msgs.find((m) => m.type === "phone.snapshot").terminal).toBe(false);
  expect(term.msgs.find((m) => m.type === "phone.snapshot").terminal).toBe(true);
  hub.emit(connId, { type: "term.data", termId: "t", data: "out" });
  const cmd = { type: "phone.cmd", connId, msg: { type: "term.input", termId: "t", data: "ls\n" } };
  plain.ws.send(JSON.stringify(cmd));
  term.ws.send(JSON.stringify(cmd));
  await Bun.sleep(80);
  expect(handled).toEqual([{ type: "term.input", termId: "t", data: "ls\n" }]);
  expect(plain.msgs.some((m) => m.type === "phone.event" && m.msg.type === "term.data")).toBe(false);
  expect(term.msgs.some((m) => m.type === "phone.event" && m.msg.type === "term.data")).toBe(true);
  plain.ws.close();
  term.ws.close();
});

test("phone.push는 올바른 모양의 토큰만 그 기기 id로 등록하고, 연결 중에는 opened/closed가 불린다", async () => {
  const hub = new Hub();
  const devices = new DeviceStore(tmp);
  const registered: [string, string][] = [];
  let open = 0;
  const push = {
    enabled: true,
    register: async (id: string, t: string) => void registered.push([id, t]),
    forget: async () => {},
    opened: () => (open++, () => void open--),
  };
  const s = await startPhoneServer({ port: 0, host: "127.0.0.1", hub, devices, pairing: new Pairing(), push });
  closer = s.close;
  const { id, key } = await devices.create("p", "phone");
  const { ws } = await connect(s.port, key);
  expect(open).toBe(1);
  const token = "ab".repeat(32);
  ws.send(JSON.stringify({ type: "phone.push", token }));
  ws.send(JSON.stringify({ type: "phone.push", token: "../../x" }));
  ws.send(JSON.stringify({ type: "phone.push", token: 5 }));
  await Bun.sleep(60);
  expect(registered).toEqual([[id, token]]);
  ws.close();
  await Bun.sleep(60);
  expect(open).toBe(0);
});

test("보낸 메시지가 들어갔는지 답한다: 다시 보내면 바로 알리고, 묻는 번호는 UUID만, 거절되면 그 번호로 이유를 알린다", async () => {
  const hub = new Hub();
  let refuse = true;
  const got: string[] = [];
  const reg = hub.register({
    snapshot: () => [],
    handle: async (m) => {
      if (m.type !== "chat.send") throw new Error("다른 실패");
      if (refuse) throw new Error("응답 중입니다");
      got.push(m.text);
      hub.emit(reg.id, { type: "chat.user", workspaceId: "/w", chatId: "main", text: m.text, sendId: m.sendId });
      if (m.text === "뒤에 실패") throw new Error("에이전트가 멈춤");
    },
  });
  const devices = new DeviceStore(tmp);
  const s = await startPhoneServer({ port: 0, host: "127.0.0.1", hub, devices, pairing: new Pairing() });
  closer = s.close;
  const { ws, msgs } = await connect(s.port, (await devices.create("p", "phone")).key);
  const [a, b] = ["0f8fad5b-d9cb-469f-a165-70867728950e", "0f8fad5b-d9cb-469f-a165-70867728950f"];
  await Bun.sleep(40); // 첫 스냅샷이 온 뒤부터 본다
  const say = async (msg: unknown) => {
    msgs.length = 0;
    ws.send(JSON.stringify(msg));
    await Bun.sleep(40);
    return msgs.map(({ at: _, connId: __, ...m }) => m);
  };
  const cmd = (sendId: string, text = "가") => ({ type: "phone.cmd", connId: reg.id, msg: { type: "chat.send", text, workspaceId: "/w", chatId: "main", sendId } });
  expect(await say(cmd(a))).toEqual([{ type: "phone.error", message: "응답 중입니다", cmd: "chat.send", sendId: a }]);
  expect(await say({ type: "phone.sent", ids: [a] })).toEqual([{ type: "phone.sent", ids: [], asked: [a] }]);
  refuse = false;
  expect((await say(cmd(a))).map((m) => m.msg.sendId)).toEqual([a]);
  // 끊긴 사이에 들어간 것을 모르고 다시 보냈다.
  expect(await say(cmd(a))).toEqual([{ type: "phone.sent", ids: [a], asked: [a] }]);
  expect(got).toEqual(["가"]);
  expect(await say({ type: "phone.sent", ids: [a, b] })).toEqual([{ type: "phone.sent", ids: [a], asked: [a, b] }]);
  for (const ids of [undefined, "x", [3], ["../x"], Array(101).fill(a)]) expect(await say({ type: "phone.sent", ids })).toEqual([]);
  // 채팅에 들어간 뒤의 실패는 다시 보낼 메시지가 아니다.
  expect((await say(cmd(b, "뒤에 실패"))).at(-1)).toEqual({ type: "phone.error", message: "에이전트가 멈춤", cmd: "chat.send" });
  expect((await say({ type: "phone.cmd", connId: reg.id, msg: { type: "commands.list", workspaceId: "/w" } })).at(-1)).toEqual({ type: "phone.error", message: "다른 실패", cmd: "commands.list" });
  ws.close();
});
