// 콘솔 오류·실패한 요청을 webview마다 세고, 비밀을 거른 것만 대상 검사를 거쳐 주는지.
import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { cleanMessage, createPageLogs, DROPPED, registerPageLog, type LoggedGuest } from "./pageLog";

const host = {};
const session = {};
function setup() {
  const sent: [number, { errors: number; failures: number }][] = [];
  const guests = new Map<number, ReturnType<typeof make>>();
  const make = (id: number, more: object = {}) => {
    const guest = Object.assign(new EventEmitter(), { id, session, hostWebContents: host as unknown, url: "http://localhost:3000/a?token=CANARY#CANARY", getType: () => "webview", getURL: () => guest.url, isDestroyed: () => false, ...more });
    guests.set(id, guest);
    return guest;
  };
  const deps = { host: () => host, localSession: () => session, fromId: (id: number) => guests.get(id) as any, send: (id: number, c: { errors: number; failures: number }) => void sent.push([id, c]) };
  const logs = createPageLogs(deps);
  const open = (id: number, more?: object) => {
    const g = make(id, more);
    logs.watch(g as unknown as LoggedGuest);
    return g;
  };
  return { logs, deps, sent, open };
}
const say = (g: EventEmitter, message: string, level = "error") => g.emit("console-message", { level, message, lineNumber: 3, sourceId: "http://u:CANARY@localhost:3000/app.js?v=CANARY" });
const navigate = (g: EventEmitter, more: object = {}) => g.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, ...more });
const settle = () => new Promise((r) => setTimeout(r, 150));

test("오류 수준의 콘솔 글과 실패한 요청만 webview마다 센다", async () => {
  const s = setup();
  const a = s.open(1);
  const b = s.open(2);
  say(a, "boom");
  say(a, "careful", "warning");
  say(a, "hello", "info");
  for (const [statusCode, error] of [[200], [304], [399], [400], [503], [undefined, "net::ERR_CONNECTION_REFUSED"], [undefined, "net::ERR_ABORTED"]] as const) s.logs.request({ webContentsId: 1, method: "GET", url: "http://localhost:3000/api?key=CANARY", statusCode, error });
  s.logs.request({ method: "GET", url: "http://localhost:3000/x", statusCode: 500 });
  const log = s.logs.read(host, 1)!;
  expect([log.errors, log.failures]).toEqual([1, 3]);
  expect(log.errorLines).toEqual(["boom (http://…@localhost:3000/app.js?v=…:3)"]);
  expect(log.failureLines).toEqual(["GET http://localhost:3000/api?key=… → 400", "GET http://localhost:3000/api?key=… → 503", "GET http://localhost:3000/api?key=… → net::ERR_CONNECTION_REFUSED"]);
  expect(log.url).toBe("http://localhost:3000/a?token=…#…");
  expect([s.logs.read(host, 2)!.errors, s.logs.read(host, 2)!.failures]).toEqual([0, 0]);
  say(b, "other");
  await settle();
  // 잠깐 모아서 webview마다 한 번씩 알린다. 내용은 알림에 담지 않는다.
  expect(s.sent).toEqual([[1, { errors: 1, failures: 3 }], [2, { errors: 1, failures: 0 }]]);
});

test("새 페이지를 열면 비우고, 같은 문서 안의 이동이나 하위 틀은 비우지 않는다", async () => {
  const s = setup();
  const g = s.open(1);
  say(g, "boom");
  navigate(g, { isSameDocument: true });
  navigate(g, { isMainFrame: false });
  expect(s.logs.read(host, 1)!.errors).toBe(1);
  await settle();
  navigate(g);
  await settle();
  expect(s.logs.read(host, 1)).toMatchObject({ errors: 0, errorLines: [] });
  expect(s.sent.at(-1)).toEqual([1, { errors: 0, failures: 0 }]);
});

test("수는 모두 세고 내용은 최근 50개만 둔다", () => {
  const s = setup();
  const g = s.open(1);
  for (let i = 0; i < 60; i++) say(g, `n${i}`);
  const log = s.logs.read(host, 1)!;
  expect([log.errors, log.errorLines.length, log.errorLines[0]!.startsWith("n10 "), log.errorLines.at(-1)!.startsWith("n59 ")]).toEqual([60, 50, true, true]);
});

test("비밀로 보이는 콘솔 글은 통째로 빼고, 섞인 주소는 가리고, 긴 글은 자른다", () => {
  for (const m of ["password=CANARY", "Authorization: Basic CANARY", 'body {"accessToken":"CANARY"}', "Set-Cookie: a=CANARY", "api_key = CANARY", "sessionId: CANARY", "client_secret:\nCANARY", "Bearer CANARYCANARY", "access_key=CANARY", "credential: CANARY", "private key = CANARY", "passphrase=CANARY", "got ghp_CANARYCANARY1234", "using sk-ant-CANARYCANARY", "AKIAIOSFODNN7CANARY0", "xoxb-CANARYCANARY", "eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.CANARY"]) expect(cleanMessage(m)).toBe(DROPPED);
  expect(cleanMessage("fetch http://u:CANARY@h/p?q=CANARY#CANARY failed\n  at data:text/plain,CANARY")).not.toContain("CANARY");
  expect(cleanMessage("Unexpected token < in JSON")).toBe("Unexpected token < in JSON");
  expect(cleanMessage("x".repeat(400))).toHaveLength(301);
});

test("다른 창, 다른 세션, 이 컴퓨터 밖의 화면, 모르는 id는 읽지 못한다", () => {
  const s = setup();
  const g = s.open(1);
  s.open(2, { session: {} });
  s.open(3, { hostWebContents: {} });
  say(g, "boom");
  expect([s.logs.read({}, 1), s.logs.read(host, 2), s.logs.read(host, 3), s.logs.read(host, 9), s.logs.read(host, "1")]).toEqual([null, null, null, null, null]);
  g.url = "https://example.com/";
  expect(s.logs.read(host, 1)).toBeNull();
});

test("닫히면 리스너와 기록과 남은 알림이 없어진다", async () => {
  const s = setup();
  const g = s.open(1);
  s.logs.watch(g as unknown as LoggedGuest);
  expect(g.listenerCount("console-message")).toBe(1);
  say(g, "boom");
  g.emit("destroyed");
  expect(["console-message", "did-start-navigation", "destroyed"].map((e) => g.listenerCount(e))).toEqual([0, 0, 0]);
  await settle();
  expect([s.sent, s.logs.read(host, 1)]).toEqual([[], null]);
});

test("붙는 webview를 보고, 세션의 요청 결과를 받고, 읽기 요청에 답한다", () => {
  const s = setup();
  const ipc = new Map<string, (e: { sender: unknown }, id: unknown) => any>();
  const window_ = new EventEmitter();
  let completed!: (d: any) => void;
  let failed!: (d: any) => void;
  registerPageLog({ handle: (c, l) => void ipc.set(c, l) }, window_, { webRequest: { onCompleted: (l) => void (completed = l), onErrorOccurred: (l) => void (failed = l) } }, s.deps);
  const g = s.open(7);
  window_.emit("did-attach-webview", {}, g);
  completed({ webContentsId: 7, method: "POST", url: "http://localhost:3000/a", statusCode: 404 });
  failed({ webContentsId: 7, method: "GET", url: "http://localhost:3000/b", error: "net::ERR_EMPTY_RESPONSE" });
  expect(ipc.get("gaon:pagelog:read")!({ sender: host }, 7)).toMatchObject({ failures: 2 });
});

test("경로에 든 알려진 꼴의 토큰은 지운다", () => {
  const s = setup();
  s.open(1);
  s.logs.request({ webContentsId: 1, method: "GET", url: "http://localhost:3000/t/ghp_CANARYCANARY1234/x", statusCode: 404 });
  expect(s.logs.read(host, 1)!.failureLines).toEqual(["GET http://localhost:3000/t/…/x → 404"]);
});

test("브라우저 칸 세션이 아닌 webview는 듣지도 알리지도 않는다", async () => {
  const s = setup();
  const g = s.open(2, { session: {} });
  say(g, "boom");
  s.logs.request({ webContentsId: 2, method: "GET", url: "http://localhost:3000/x", statusCode: 500 });
  await settle();
  expect([g.listenerCount("console-message"), s.sent]).toEqual([0, []]);
});
