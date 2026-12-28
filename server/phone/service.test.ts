import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import WebSocket from "ws";
import type { PhonePaired } from "../../shared/protocol";
import { DeviceStore } from "../devices/store";
import { Hub } from "./hub";
import { createPhoneService, type PhoneService } from "./service";

let tmp: string;
let svc: PhoneService | undefined;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "phone-svc-"));
});
afterEach(async () => {
  await svc?.close();
  svc = undefined;
  await rm(tmp, { recursive: true, force: true });
});

const make = (devices = new DeviceStore(tmp)) =>
  (svc = createPhoneService({ hub: new Hub(), devices, port: 0, host: "127.0.0.1", addresses: () => ["192.168.0.5", "100.64.0.9"] }));

test("pair는 리스너를 열고 gaon://pair 링크를 돌려준다", async () => {
  const s = make();
  const { link, expiresAt } = await s.pair();
  const u = new URL(link);
  expect(u.protocol).toBe("gaon:");
  expect(u.host).toBe("pair");
  expect(u.searchParams.get("host")).toBe("192.168.0.5,100.64.0.9");
  expect(Number(u.searchParams.get("port"))).toBeGreaterThan(0);
  expect(expiresAt).toBeGreaterThan(Date.now());
  // 링크의 티켓으로 실제로 페어링된다.
  const res = await fetch(`http://127.0.0.1:${u.searchParams.get("port")}/pair`, {
    method: "POST",
    body: JSON.stringify({ ticket: u.searchParams.get("ticket"), name: "폰" }),
  });
  expect(res.status).toBe(200);
});

test("포트를 이미 다른 프로세스가 쓰고 있으면 pair가 거부되고(앱이 죽지 않게), 포트가 비면 다시 열 수 있다", async () => {
  const { createServer } = await import("node:net");
  const taken = createServer();
  await new Promise<void>((r) => taken.listen(0, "127.0.0.1", r));
  const port = (taken.address() as { port: number }).port;
  svc = createPhoneService({ hub: new Hub(), devices: new DeviceStore(tmp), port, host: "127.0.0.1", addresses: () => ["127.0.0.1"] });
  await expect(svc.pair()).rejects.toThrow();
  await new Promise<void>((r) => taken.close(() => r()));
  const { link } = await svc.pair();
  expect(new URL(link).searchParams.get("port")).toBe(String(port));
});

test("pair를 두 번 불러도 리스너는 하나이고 티켓은 서로 다르다", async () => {
  const s = make();
  const a = new URL((await s.pair()).link);
  const b = new URL((await s.pair()).link);
  expect(a.searchParams.get("port")).toBe(b.searchParams.get("port"));
  expect(a.searchParams.get("ticket")).not.toBe(b.searchParams.get("ticket"));
});

test("start는 페어링된 기기가 없으면 리스너를 열지 않는다", async () => {
  const s = make();
  await s.start();
  expect(s.port()).toBeNull();
});

test("start는 페어링된 폰이 있으면 리스너를 연다", async () => {
  const devices = new DeviceStore(tmp);
  await devices.create("p", "phone");
  const s = make(devices);
  await s.start();
  expect(s.port()).toBeGreaterThan(0);
});

test("status 기기만 있으면 start는 리스너를 열지 않는다", async () => {
  const devices = new DeviceStore(tmp);
  await devices.create("s", "status");
  const s = make(devices);
  await s.start();
  expect(s.port()).toBeNull();
});

test("pair({terminal:true})로 붙은 기기는 터미널 허용(phone-term) scope를 받는다", async () => {
  const devices = new DeviceStore(tmp);
  const s = make(devices);
  const redeem = async (opts?: { terminal?: boolean }) => {
    const u = new URL((await s.pair(opts)).link);
    const res = await fetch(`http://127.0.0.1:${u.searchParams.get("port")}/pair`, {
      method: "POST",
      body: JSON.stringify({ ticket: u.searchParams.get("ticket"), name: "폰" }),
    });
    return ((await res.json()) as { key: string }).key;
  };
  expect(devices.verify(await redeem())?.scope).toBe("phone");
  expect(devices.verify(await redeem({ terminal: true }))?.scope).toBe("phone-term");
});

const redeem = async (link: string, name = "폰") => {
  const u = new URL(link);
  const res = await fetch(`http://127.0.0.1:${u.searchParams.get("port")}/pair`, { method: "POST", body: JSON.stringify({ ticket: u.searchParams.get("ticket"), name }) });
  return ((await res.json()) as { key: string }).key;
};
const attach = async (port: number, key: string) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/phone`, { headers: { authorization: `Bearer ${key}` } });
  await new Promise((r, j) => (ws.once("open", r), ws.once("error", j)));
  return ws;
};
const status = (port: number, key: string) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/phone`, { headers: { authorization: `Bearer ${key}` } });
  return new Promise((r) => (ws.once("open", () => (ws.close(), r(101))), ws.once("unexpected-response", (_q, res) => r(res.statusCode))));
};

test("링크를 쓴 폰을 pairId로 알리고, 알림에 티켓을 싣지 않는다", async () => {
  const s = make();
  const got: (PhonePaired | undefined)[] = [];
  const off = s.subscribe((p) => got.push(p));
  const a = await s.pair();
  const b = await s.pair();
  expect(a.pairId).not.toBe(b.pairId);
  await redeem(b.link, "내 아이폰");
  expect(got).toEqual([{ pairId: b.pairId, name: "내 아이폰" }]);
  expect(b.link).not.toContain(b.pairId);
  expect(s.devices()).toMatchObject([{ name: "내 아이폰", terminal: false, online: false }]);
  off();
  await redeem(a.link);
  expect(got).toHaveLength(1);
});

test("devices는 폰만 보이고 접속 상태를 따라가며, 바뀔 때마다 알린다", async () => {
  const devices = new DeviceStore(tmp);
  await devices.create("상태 막대", "status");
  const s = make(devices);
  const key = await redeem((await s.pair({ terminal: true })).link);
  let changes = 0;
  s.subscribe(() => changes++);
  const ws = await attach(s.port()!, key);
  expect(s.devices()).toMatchObject([{ name: "폰", terminal: true, online: true }]);
  expect(JSON.stringify(s.devices())).not.toContain(key);
  ws.close();
  await Bun.sleep(50);
  expect(s.devices()).toMatchObject([{ online: false }]);
  expect(changes).toBe(2);
});

test("revoke하면 그 폰의 열린 소켓이 모두 바로 끊기고 다시 못 붙으며, 다른 폰은 그대로다", async () => {
  const devices = new DeviceStore(tmp);
  const forgot: string[] = [];
  const s = (svc = createPhoneService({
    hub: new Hub(), devices, port: 0, host: "127.0.0.1", addresses: () => ["127.0.0.1"],
    push: { enabled: true, register: async () => {}, forget: async (id) => void forgot.push(id), opened: () => () => {} },
  }));
  const key = await redeem((await s.pair()).link, "잃어버린 폰");
  const other = await redeem((await s.pair()).link, "새 폰");
  const port = s.port()!;
  const sockets = [await attach(port, key), await attach(port, key)];
  const kept = await attach(port, other);
  const closed = Promise.all(sockets.map((ws) => new Promise((r) => ws.once("close", r))));
  const id = s.devices().find((d) => d.name === "잃어버린 폰")!.id;
  await s.revoke(id);
  await closed;
  expect(kept.readyState).toBe(WebSocket.OPEN);
  expect(await status(port, key)).toBe(401);
  expect(s.devices().map((d) => d.name)).toEqual(["새 폰"]);
  expect(forgot).toEqual([id]);
  // 다시 켜도 되살아나지 않는다.
  expect(new DeviceStore(tmp).verify(key)).toBeNull();
  kept.close();
});

test("revoke는 폰이 아닌 기기와 없는 id를 거부한다", async () => {
  const devices = new DeviceStore(tmp);
  const { id, key } = await devices.create("상태 막대", "status");
  const s = make(devices);
  await expect(s.revoke(id)).rejects.toThrow("연결된 폰을 찾을 수 없습니다");
  await expect(s.revoke("nope")).rejects.toThrow("연결된 폰을 찾을 수 없습니다");
  expect(devices.verify(key)).not.toBeNull();
});

test("이 기능 전에 저장된 devices.json의 폰이 그대로 붙고, 목록에 보이고, 해제해도 다른 기록은 남는다", async () => {
  const hash = (k: string) => createHash("sha256").update(k).digest("hex");
  // 예전 앱이 쓰던 모양 그대로.
  const old = [
    { id: "a", name: "예전 폰", scope: "phone", hash: hash("ka") },
    { id: "b", name: "터미널 폰", scope: "phone-term", hash: hash("kb") },
    { id: "c", name: "상태", scope: "status", hash: hash("kc") },
  ];
  await writeFile(path.join(tmp, "devices.json"), JSON.stringify(old));
  const s = make();
  await s.start();
  const ws = await attach(s.port()!, "ka");
  expect(s.devices()).toEqual([
    { id: "a", name: "예전 폰", terminal: false, online: true },
    { id: "b", name: "터미널 폰", terminal: true, online: false },
  ]);
  expect(await status(s.port()!, "kb")).toBe(101);
  // 읽고 붙는 것만으로 파일을 바꾸지 않는다.
  expect(JSON.parse(await readFile(path.join(tmp, "devices.json"), "utf8"))).toEqual(old);
  await s.revoke("b");
  expect(JSON.parse(await readFile(path.join(tmp, "devices.json"), "utf8"))).toEqual([old[0], old[2]]);
  expect(ws.readyState).toBe(WebSocket.OPEN);
  ws.close();
});

test("변경 보기는 기본이 꺼짐이고, 켜고 끄면 열린 소켓에 바로 먹고 파일에 남는다", async () => {
  const hub = new Hub();
  const handled: string[] = [];
  const reg = hub.register({ snapshot: () => [], handle: async (m) => void handled.push(m.type) });
  const s = (svc = createPhoneService({ hub, devices: new DeviceStore(tmp), port: 0, host: "127.0.0.1", addresses: () => ["127.0.0.1"] }));
  const open = async (key: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${s.port()}/phone`, { headers: { authorization: `Bearer ${key}` } });
    const got: any[] = [];
    ws.on("message", (d) => got.push(JSON.parse(String(d))));
    await new Promise((r, j) => (ws.once("open", r), ws.once("error", j)));
    return { ws, got };
  };
  // 터미널을 허용한 폰이라도 변경 보기는 따로다.
  const a = await open(await redeem((await s.pair({ terminal: true })).link, "가"));
  const b = await open(await redeem((await s.pair()).link, "나"));
  const id = s.devices().find((d) => d.name === "가")!.id;
  const ask = (ws: WebSocket) => ws.send(JSON.stringify({ type: "phone.cmd", connId: reg.id, msg: { type: "changes.list", workspaceId: "/w" } }));
  const tell = () => hub.emit(reg.id, { type: "changes", workspaceId: "/w", repo: true, branch: "main", files: [{ path: "비밀.txt", xy: " M" }] });
  const seen = (x: { got: any[] }) => x.got.filter((m) => m.type === "phone.event").length;

  ask(a.ws);
  tell();
  await Bun.sleep(50);
  expect(handled).toEqual([]);
  expect(a.got.find((m) => m.type === "phone.error")?.message).toContain("폰에서 쓸 수 없는 명령");
  expect(a.got.find((m) => m.type === "phone.snapshot")).toMatchObject({ terminal: true });
  expect(a.got.some((m) => m.changes)).toBe(false);
  expect([seen(a), seen(b)]).toEqual([0, 0]);

  let told = 0;
  s.subscribe(() => told++);
  await s.allowChanges(id, true);
  expect(told).toBe(1);
  ask(a.ws);
  tell();
  await Bun.sleep(50);
  expect(handled).toEqual(["changes.list"]);
  expect(a.got.filter((m) => m.type === "phone.snapshot").at(-1)).toMatchObject({ terminal: true, changes: true });
  expect([seen(a), seen(b)]).toEqual([1, 0]);
  expect(s.devices().map((d) => [d.name, d.changes])).toEqual([["가", true], ["나", undefined]]);
  expect(new DeviceStore(tmp).list().find((d) => d.id === id)?.changes).toBe(true);

  await s.allowChanges(id, false);
  ask(a.ws);
  tell();
  await Bun.sleep(50);
  expect(handled).toEqual(["changes.list"]);
  expect(a.got.filter((m) => m.type === "phone.snapshot").at(-1).changes).toBeUndefined();
  expect([seen(a), seen(b)]).toEqual([1, 0]);
  expect(await readFile(path.join(tmp, "devices.json"), "utf8")).not.toContain("changes");
  a.ws.close();
  b.ws.close();
});

test("원격 제어는 따로 켜고 끄며 파일에 남고, 변경 보기를 켜지 않는다", async () => {
  const devices = new DeviceStore(tmp);
  const { id } = await devices.create("가", "phone");
  const s = make(devices);
  await s.allowControl(id, true);
  expect(s.devices()[0]).toMatchObject({ control: true });
  expect(s.devices()[0]!.changes).toBeUndefined();
  expect(new DeviceStore(tmp).list()[0]).toMatchObject({ control: true });
  await s.allowControl(id, false);
  expect(await readFile(path.join(tmp, "devices.json"), "utf8")).not.toContain("control");
  await expect(s.allowControl("nope", true)).rejects.toThrow("연결된 폰을 찾을 수 없습니다");
});

test("변경 보기는 폰이 아닌 기기와 없는 id에는 켤 수 없고, 다른 기록을 바꾸지 않는다", async () => {
  const devices = new DeviceStore(tmp);
  const { id } = await devices.create("상태 막대", "status");
  const s = make(devices);
  await expect(s.allowChanges(id, true)).rejects.toThrow("연결된 폰을 찾을 수 없습니다");
  await expect(s.allowChanges("nope", true)).rejects.toThrow("연결된 폰을 찾을 수 없습니다");
  expect(await readFile(path.join(tmp, "devices.json"), "utf8")).not.toContain("changes");
});

test("devices.json의 changes가 true가 아닌 값이면 꺼진 것으로 읽는다", async () => {
  await writeFile(path.join(tmp, "devices.json"), JSON.stringify([1, "true", {}].map((changes, i) => ({ id: `${i}`, name: "폰", scope: "phone", hash: createHash("sha256").update(`k${i}`).digest("hex"), changes }))));
  const s = make();
  expect(s.devices().some((d) => d.changes)).toBe(false);
  expect(new DeviceStore(tmp).verify("k0")).toEqual({ id: "0", scope: "phone" });
});
