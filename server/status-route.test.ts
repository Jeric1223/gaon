import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { BRAND } from "../shared/brand";
import { DeviceStore } from "./devices/store";
import { startServer } from "./index";

const TOKEN = "local-token";
const status = async () => ({ summary: [], pendingApprovals: 0, lastCheckAt: null });
let closer: (() => Promise<void>) | undefined;
let tmp: string | undefined;
afterEach(async () => {
  await closer?.();
  closer = undefined;
  if (tmp) await rm(tmp, { recursive: true, force: true });
});

async function boot() {
  tmp = await mkdtemp(path.join(tmpdir(), "route-"));
  const devices = new DeviceStore(path.join(tmp, "s"));
  const s = await startServer({ port: 0, localToken: TOKEN, status, devices });
  closer = s.close;
  return { port: s.port, devices };
}

test("/status는 로컬 토큰으로 200", async () => {
  const { port } = await boot();
  const r = await fetch(`http://127.0.0.1:${port}/status`, { headers: { [BRAND.tokenHeader]: TOKEN } });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ summary: [], pendingApprovals: 0, lastCheckAt: null });
});

test("/status는 기기 키(Bearer)로 200", async () => {
  const { port, devices } = await boot();
  const { key } = await devices.create("폰", "status");
  const r = await fetch(`http://127.0.0.1:${port}/status`, { headers: { authorization: `Bearer ${key}` } });
  expect(r.status).toBe(200);
});

test("폐기된 기기 키는 401", async () => {
  const { port, devices } = await boot();
  const { id, key } = await devices.create("폰", "status");
  devices.revoke(id);
  const r = await fetch(`http://127.0.0.1:${port}/status`, { headers: { authorization: `Bearer ${key}` } });
  expect(r.status).toBe(401);
});

test("기기 키로는 /status 외 경로(/health)에 접근 불가", async () => {
  const { port, devices } = await boot();
  const { key } = await devices.create("폰", "status");
  const r = await fetch(`http://127.0.0.1:${port}/health`, { headers: { authorization: `Bearer ${key}` } });
  expect(r.status).toBe(401);
});

test("인증 없는 /status는 401", async () => {
  const { port } = await boot();
  expect((await fetch(`http://127.0.0.1:${port}/status`)).status).toBe(401);
});
