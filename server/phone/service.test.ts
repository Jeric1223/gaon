import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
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
