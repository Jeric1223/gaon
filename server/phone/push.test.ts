import { afterEach, beforeEach, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Hub } from "./hub";
import { apnsJwt, createPush, type PushSend } from "./push";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "phone-push-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const setup = (over: { enabled?: boolean } = {}) => {
  const hub = new Hub();
  const sent: { token: string; title: string; body: string }[] = [];
  const send: PushSend = async (token, n) => void sent.push({ token, ...n });
  const push = createPush({ dir: tmp, hub, send: over.enabled === false ? null : send });
  return { hub, push, sent };
};
const done = { type: "chat.event", workspaceId: "/w", chatId: "main", event: { type: "done" } } as const;
const ask = { type: "permission.request", workspaceId: "/w", chatId: "main", id: "p1", tool: "Bash" } as const;
const tick = () => Bun.sleep(20);

test("폰이 연결돼 있지 않으면 응답 완료와 권한 요청이 푸시로 간다", async () => {
  const { hub, push, sent } = setup();
  await push.register("d1", "tok1");
  hub.emit("c", done);
  hub.emit("c", ask);
  await tick();
  expect(sent.map((s) => [s.token, s.title])).toEqual([
    ["tok1", "응답 완료"],
    ["tok1", "권한 요청"],
  ]);
  expect(sent[1]!.body).toContain("Bash");
});

test("폰이 앱을 열어 두고 있으면(연결 중) 푸시를 보내지 않는다", async () => {
  const { hub, push, sent } = setup();
  await push.register("d1", "tok1");
  const closed = push.opened();
  hub.emit("c", done);
  await tick();
  expect(sent).toEqual([]);
  closed();
  hub.emit("c", done);
  await tick();
  expect(sent).toHaveLength(1);
});

test("done이 아닌 채팅 이벤트는 푸시하지 않는다", async () => {
  const { hub, push, sent } = setup();
  await push.register("d1", "tok1");
  hub.emit("c", { type: "chat.event", workspaceId: "/w", chatId: "main", event: { type: "text", text: "hi" } });
  await tick();
  expect(sent).toEqual([]);
});

test("같은 기기가 토큰을 다시 등록하면 덮어쓰고, 토큰은 파일로 남아 재시작 후에도 쓴다", async () => {
  const a = setup();
  await a.push.register("d1", "old");
  await a.push.register("d1", "new");
  const b = setup();
  b.hub.emit("c", done);
  await tick();
  expect(b.sent.map((s) => s.token)).toEqual(["new"]);
});

test("전송 설정이 없으면(send=null) 등록과 이벤트가 조용히 무시된다", async () => {
  const { hub, push, sent } = setup({ enabled: false });
  await push.register("d1", "tok1");
  hub.emit("c", done);
  await tick();
  expect(sent).toEqual([]);
  expect(push.enabled).toBe(false);
});

test("한 기기로의 전송 실패가 다른 기기 전송을 막지 않는다", async () => {
  const hub = new Hub();
  const got: string[] = [];
  const push = createPush({
    dir: tmp,
    hub,
    send: async (token) => {
      if (token === "bad") throw new Error("410");
      got.push(token);
    },
  });
  await push.register("d1", "bad");
  await push.register("d2", "good");
  hub.emit("c", done);
  await tick();
  expect(got).toEqual(["good"]);
});

test("apnsJwt는 ES256 서명이 붙은 3 조각 토큰이고 헤더에 kid, 본문에 iss가 있다", () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const jwt = apnsJwt({ keyPem: pem, keyId: "KEY1", teamId: "TEAM1", now: 1_700_000_000 });
  const [h, b, sig] = jwt.split(".") as [string, string, string];
  expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY1" });
  expect(JSON.parse(Buffer.from(b, "base64url").toString())).toEqual({ iss: "TEAM1", iat: 1_700_000_000 });
  expect(Buffer.from(sig, "base64url")).toHaveLength(64); // ieee-p1363: r||s
});
