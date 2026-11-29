import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";
import type { ChatEvent, ServerMsg } from "../../shared/protocol";
import { Connection } from "../connection";
import { DeviceStore } from "../devices/store";
import { Hub } from "./hub";
import { createPhoneService, type PhoneService } from "./service";

let tmp: string;
let svc: PhoneService | undefined;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "phone-e2e-"));
});
afterEach(async () => {
  await svc?.close();
  await rm(tmp, { recursive: true, force: true });
});

test("맥에서 연 채팅을 폰이 페어링해 보고, 폰에서 보낸 글에 답이 양쪽에 온다", async () => {
  const hub = new Hub();
  const phone = (svc = createPhoneService({ hub, devices: new DeviceStore(tmp), port: 0, host: "127.0.0.1", addresses: () => ["127.0.0.1"] }));
  const mac: ServerMsg[] = [];
  const conn = new Connection((m) => mac.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [],
      open: () => ({
        async *send(text: string): AsyncGenerator<ChatEvent> {
          yield { type: "text", text: `echo ${text.slice(-2)}` };
          yield { type: "done" };
        },
        interrupt: async () => {},
        close: async () => {},
      }),
    },
    startGateway: async () => {
      throw new Error("미사용");
    },
    hub,
    phone,
  });
  const dir = path.join(tmp, "proj");
  await mkdir(dir);
  await conn.handle({ type: "workspace.open", dir });
  await conn.handle({ type: "chat.open", harness: "claude" });
  await conn.handle({ type: "chat.send", text: "먼저" });

  // 맥 화면이 링크를 받아 폰이 페어링한다.
  await conn.handle({ type: "phone.pair" });
  const link = new URL((mac.find((m) => m.type === "phone.pair") as { link: string }).link);
  const base = `http://127.0.0.1:${link.searchParams.get("port")}`;
  const { key } = (await (await fetch(`${base}/pair`, { method: "POST", body: JSON.stringify({ ticket: link.searchParams.get("ticket"), name: "폰" }) })).json()) as { key: string };

  const ws = new WebSocket(`${base.replace("http", "ws")}/phone`, { headers: { authorization: `Bearer ${key}` } });
  const got: any[] = [];
  ws.on("message", (d) => got.push(JSON.parse(String(d))));
  await new Promise((r) => ws.once("open", r));
  await Bun.sleep(50);

  // 늦게 붙어도 지난 대화가 스냅샷에 있다.
  const snap = got[0];
  expect(snap.type).toBe("phone.snapshot");
  const chat = snap.conns[0].workspaces[0].chats[0];
  expect(chat.items).toEqual([{ type: "user", text: "먼저" }, { type: "text", text: "echo 먼저" }, { type: "done" }]);

  // 폰에서 보내면 폰·맥 모두에 흐른다.
  ws.send(JSON.stringify({ type: "phone.cmd", connId: snap.conns[0].connId, msg: { type: "chat.send", text: "폰에서" } }));
  await Bun.sleep(100);
  const phoneEvents = got.filter((m) => m.type === "phone.event").map((m) => m.msg);
  expect(phoneEvents.map((m) => m.type)).toEqual(["chat.user", "chat.event", "chat.event"]);
  expect(mac.filter((m) => m.type === "chat.user")).toMatchObject([{ text: "폰에서", from: "phone" }]);
  ws.close();
});
