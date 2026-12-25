import { afterEach, expect, test } from "bun:test";
import { discordAdapter, slackAdapter, telegramAdapter } from "./adapters";

type Req = { method: string; path: string; auth: string | null; body: unknown };
let server: ReturnType<typeof Bun.serve> | undefined;
afterEach(() => server?.stop(true));

/** 가짜 플랫폼 서버. routes는 "METHOD 경로"(쿼리 제외) → 응답 JSON을 돌려주는 함수. */
function fake(routes: Record<string, (url: URL, n: number) => unknown>) {
  const reqs: Req[] = [];
  const count: Record<string, number> = {};
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const key = `${req.method} ${url.pathname}`;
      const body = req.method === "POST" ? await req.json() : undefined;
      reqs.push({ method: req.method, path: url.pathname + url.search, auth: req.headers.get("authorization"), body });
      const route = routes[key];
      if (!route) return new Response("no", { status: 404 });
      count[key] = (count[key] ?? 0) + 1;
      return Response.json(route(url, count[key]!));
    },
  });
  return { base: `http://127.0.0.1:${server.port}`, reqs };
}

test("telegram: 첫 폴링은 지난 글을 건너뛰고 offset만 잡는다. 그 채팅의 글만 받고, 답은 sendMessage", async () => {
  const f = fake({
    "GET /botT0K/getUpdates": (url, n) =>
      n === 1
        ? { ok: true, result: [{ update_id: 5, message: { from: { id: 1 }, chat: { id: 42 }, text: "옛 글" } }] }
        : { ok: true, result: [
            { update_id: 6, message: { from: { id: 7 }, chat: { id: 42 }, text: "안녕" } },
            { update_id: 7, message: { from: { id: 7 }, chat: { id: 99 }, text: "다른 방" } },
          ] },
    "POST /botT0K/sendMessage": () => ({ ok: true }),
  });
  const a = telegramAdapter({ token: "T0K", channel: "42", base: f.base });
  expect(await a.poll()).toEqual([]);
  expect(await a.poll()).toEqual([{ user: "7", text: "안녕" }]);
  await a.send("답장");
  expect(f.reqs.map((r) => r.path)).toEqual(["/botT0K/getUpdates?timeout=0", "/botT0K/getUpdates?timeout=0&offset=6", "/botT0K/sendMessage"]);
  expect(f.reqs.at(-1)!.body).toEqual({ chat_id: "42", text: "답장" });
});

test("slack: 시작 시각 이후 글만, 봇 글은 빼고 오래된 것부터. Bearer 토큰으로 chat.postMessage", async () => {
  const f = fake({
    "GET /conversations.history": (url, n) =>
      n === 1 ? { ok: true, messages: [] } : { ok: true, messages: [
        { user: "U2", text: "두번째", ts: "200.2" },
        { bot_id: "B1", text: "봇 글", ts: "150.0" },
        { user: "U1", text: "첫번째", ts: "100.1" },
      ] },
    "POST /chat.postMessage": () => ({ ok: true }),
  });
  const a = slackAdapter({ token: "xoxb-1", channel: "C1", base: f.base, now: () => 50_000 });
  expect(await a.poll()).toEqual([]);
  expect(await a.poll()).toEqual([{ user: "U1", text: "첫번째" }, { user: "U2", text: "두번째" }]);
  await a.send("답");
  expect(f.reqs[0]!.path).toBe("/conversations.history?channel=C1&oldest=50");
  expect(f.reqs[1]!.path).toBe("/conversations.history?channel=C1&oldest=50");
  expect(f.reqs.at(-1)).toMatchObject({ auth: "Bearer xoxb-1", body: { channel: "C1", text: "답" } });
  await a.poll();
  expect(f.reqs.at(-1)!.path).toBe("/conversations.history?channel=C1&oldest=200.2");
});

test("discord: 첫 폴링은 가장 최근 id만 잡고, 그 뒤 글을 오래된 것부터(봇 글 제외). Bot 토큰으로 보낸다", async () => {
  const f = fake({
    "GET /channels/C9/messages": (url, n) =>
      n === 1 ? [{ id: "10", author: { id: "u1" }, content: "옛 글" }]
        : [{ id: "12", author: { id: "u2" }, content: "둘" }, { id: "11", author: { id: "b", bot: true }, content: "봇" }],
    "POST /channels/C9/messages": () => ({ id: "13" }),
  });
  const a = discordAdapter({ token: "D1", channel: "C9", base: f.base });
  expect(await a.poll()).toEqual([]);
  expect(await a.poll()).toEqual([{ user: "u2", text: "둘" }]);
  await a.send("답");
  expect(f.reqs.map((r) => r.path)).toEqual(["/channels/C9/messages?limit=1", "/channels/C9/messages?after=10", "/channels/C9/messages"]);
  expect(f.reqs.at(-1)).toMatchObject({ auth: "Bot D1", body: { content: "답" } });
  expect(a.maxLength).toBe(2000);
});

test("플랫폼이 오류를 주면 poll이 던진다(토큰이 틀렸을 때 상태로 보이게)", async () => {
  const f = fake({ "GET /botBAD/getUpdates": () => ({ ok: false, description: "Unauthorized" }) });
  await expect(telegramAdapter({ token: "BAD", channel: "1", base: f.base }).poll()).rejects.toThrow("Unauthorized");
});
