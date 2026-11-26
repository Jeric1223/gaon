import { afterEach, expect, test } from "bun:test";
import WebSocket from "ws";
import { BRAND } from "../shared/brand";
import { startServer } from "./index";

const TOKEN = "test-token-123";
let closer: (() => Promise<void>) | undefined;
afterEach(async () => {
  await closer?.();
  closer = undefined;
});

async function boot() {
  const s = await startServer({ port: 0, localToken: TOKEN });
  closer = s.close;
  return s.port;
}

test("토큰 없는 HTTP 요청은 401", async () => {
  const port = await boot();
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  expect(res.status).toBe(401);
});

test("틀린 토큰은 401", async () => {
  const port = await boot();
  const res = await fetch(`http://127.0.0.1:${port}/health`, { headers: { [BRAND.tokenHeader]: "wrong" } });
  expect(res.status).toBe(401);
});

test("맞는 토큰이면 /health 200", async () => {
  const port = await boot();
  const res = await fetch(`http://127.0.0.1:${port}/health`, { headers: { [BRAND.tokenHeader]: TOKEN } });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});

test("WS: 토큰 없으면 1008로 닫힘", async () => {
  const port = await boot();
  const code = await new Promise<number>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on("close", (c) => resolve(c));
    ws.on("error", () => {});
  });
  expect(code).toBe(1008);
});

test("WS: 틀린 토큰도 1008", async () => {
  const port = await boot();
  const code = await new Promise<number>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=nope`);
    ws.on("close", (c) => resolve(c));
    ws.on("error", () => {});
  });
  expect(code).toBe(1008);
});

test("WS: 맞는 토큰이면 hello 수신", async () => {
  const port = await boot();
  const msg = await new Promise<{ type: string }>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${TOKEN}`);
    ws.on("message", (d) => {
      resolve(JSON.parse(d.toString()));
      ws.close();
    });
    ws.on("error", reject);
  });
  expect(msg.type).toBe("hello");
});
