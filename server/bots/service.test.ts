import { afterEach, expect, test } from "bun:test";
import { Hub } from "../phone/hub";
import { createBotService } from "./service";

let server: ReturnType<typeof Bun.serve> | undefined;
afterEach(() => server?.stop(true));

function memorySecrets() {
  const m = new Map<string, string>();
  return { m, get: async (k: string) => m.get(k), set: async (k: string, v: string) => void m.set(k, v) };
}

test("토큰은 비밀 저장소에만 두고, 상태에는 있는지만 보인다. 토큰 없이·빈 채널로는 시작하지 않는다", async () => {
  const secrets = memorySecrets();
  const bots = createBotService({ hub: new Hub(), secrets });
  await expect(bots.start("telegram", { channel: "42", allowUser: "7" })).rejects.toThrow("토큰을 먼저 저장하세요");
  await expect(bots.setToken("telegram", "  ")).rejects.toThrow("토큰이 비었습니다");
  await bots.setToken("telegram", " T0K ");
  expect(secrets.m.get("bot.telegram.token")).toBe("T0K");
  await expect(bots.start("telegram", { channel: " ", allowUser: "7" })).rejects.toThrow("채널 id와 허락할 사용자 id를 적으세요");
  const s = await bots.status();
  expect(s.find((b) => b.platform === "telegram")).toEqual({ platform: "telegram", running: false, hasToken: true });
  expect(JSON.stringify(s)).not.toContain("T0K");
});

test("시작하면 가짜 서버를 폴링하고, 플랫폼 오류는 상태에 남긴다. 멈추면 더 부르지 않는다", async () => {
  let polls = 0;
  server = Bun.serve({ port: 0, fetch: () => (polls++, Response.json({ ok: false, description: "Unauthorized" })) });
  const secrets = memorySecrets();
  const bots = createBotService({ hub: new Hub(), secrets, bases: { telegram: `http://127.0.0.1:${server.port}` }, intervalMs: 10 });
  await bots.setToken("telegram", "BAD");
  await bots.start("telegram", { channel: "42", allowUser: "7" });
  for (let i = 0; i < 50 && polls < 2; i++) await Bun.sleep(10);
  expect((await bots.status()).find((b) => b.platform === "telegram")).toEqual({ platform: "telegram", running: true, hasToken: true, channel: "42", allowUser: "7", error: "Unauthorized" });
  bots.stop("telegram");
  const after = polls;
  await Bun.sleep(50);
  expect(polls).toBe(after);
  expect((await bots.status()).find((b) => b.platform === "telegram")!.running).toBe(false);
});
