// 어느 화면을 읽을 수 있는지와, 끝나면 언제나 debugger가 떨어지는지. 가짜 webContents로 본다.
import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { BUSY, checkTarget, createInspector, type Guest, type InspectDeps } from "./inspect";

const host = {};
const local = {};
const raw = { selector: "#a", tree: { tag: "div", attrs: [], children: ["글"] }, styles: [], cut: false };

function fakeGuest(more: Partial<{ type: string; url: string; host: unknown; session: unknown }> = {}) {
  const calls: string[] = [];
  let attached = false;
  let url = more.url ?? "http://localhost:3000/";
  let destroyed = false;
  const fail = new Set<string>();
  const debuggerFake = Object.assign(new EventEmitter(), {
    isAttached: () => attached,
    attach: () => {
      calls.push("attach");
      attached = true;
    },
    detach: () => {
      calls.push("detach");
      attached = false;
    },
    sendCommand: async (method: string) => {
      calls.push(method);
      if (fail.has(method)) throw new Error("CANARY 페이지 글");
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "f" } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (method === "DOM.resolveNode") return { object: { objectId: "o" } };
      if (method === "Runtime.callFunctionOn") return { result: { value: raw } };
      return {};
    },
  });
  const guest = Object.assign(new EventEmitter(), {
    getType: () => more.type ?? "webview",
    getURL: () => url,
    isDestroyed: () => destroyed,
    hostWebContents: "host" in more ? more.host : host,
    session: "session" in more ? more.session : local,
    debugger: debuggerFake,
  });
  return {
    guest: guest as Guest & EventEmitter,
    calls,
    fail,
    move: (to: string) => (url = to),
    destroy: () => ((destroyed = true), guest.emit("destroyed")),
    attached: () => attached,
    occupy: () => (attached = true),
    pickNode: () => debuggerFake.emit("message", {}, "Overlay.inspectNodeRequested", { backendNodeId: 7 }),
    drop: () => ((attached = false), debuggerFake.emit("detach", {}, "devtools")),
  };
}
const deps = (guest: Guest, sender: unknown = host): InspectDeps => ({ host: () => sender, localSession: () => local, fromId: (id) => (id === 2 ? guest : undefined) });
const tick = () => new Promise((r) => setTimeout(r, 0));
const listening = (g: EventEmitter) => ["destroyed", "did-start-navigation", "before-input-event"].reduce((n, e) => n + g.listenerCount(e), 0);

test("브라우저 칸의 webview만 읽는다", () => {
  const ok = fakeGuest();
  expect(checkTarget(deps(ok.guest), host, 2)).toBe(ok.guest);
  // 팩 위젯: 로그인 세션이 다른 partition.
  expect(checkTarget(deps(fakeGuest({ session: {} }).guest), host, 2)).toBeUndefined();
  // 다른 창에 붙은 webview.
  expect(checkTarget(deps(fakeGuest({ host: {} }).guest), host, 2)).toBeUndefined();
  // 앱 창 자신(webview가 아님).
  expect(checkTarget(deps(fakeGuest({ type: "window" }).guest), host, 2)).toBeUndefined();
  // 앱 창이 아닌 곳에서 온 요청. 그 창에 붙은 webview여도 읽지 않는다.
  const other = {};
  expect(checkTarget(deps(ok.guest), other, 2)).toBeUndefined();
  expect(checkTarget(deps(fakeGuest({ host: other }).guest), other, 2)).toBeUndefined();
  for (const id of [99, "2", 2.5, undefined]) expect(checkTarget(deps(ok.guest), host, id)).toBeUndefined();
  for (const url of ["https://example.com/", "data:text/html,x", "file:///etc/passwd", ""]) expect(checkTarget(deps(fakeGuest({ url }).guest), host, 2)).toBeUndefined();
});

test("거부한 화면에는 debugger를 붙이지 않는다", async () => {
  const widget = fakeGuest({ session: {} });
  expect(await createInspector(deps(widget.guest)).pick(host, 2)).toMatchObject({ ok: false });
  expect(widget.calls).toEqual([]);
});

test("고르면 요소를 돌려주고 debugger를 뗀다", async () => {
  const g = fakeGuest({ url: "http://localhost:3000/?t=CANARY" });
  const done = createInspector(deps(g.guest)).pick(host, 2);
  await tick();
  g.pickNode();
  expect(await done).toEqual({ ok: true, element: { url: "http://localhost:3000/?t=…", selector: "#a", html: "<div>글</div>", styles: [] } });
  expect([g.attached(), g.calls.at(-1), listening(g.guest)]).toEqual([false, "detach", 0]);
});

type G = ReturnType<typeof fakeGuest>;
test.each<[string, (g: G, inspector: ReturnType<typeof createInspector>) => void]>([
  ["앱의 취소", (_g, i) => i.cancel(host, 2)],
  ["webview 안의 Esc", (g) => g.guest.emit("before-input-event", { preventDefault() {} }, { type: "keyDown", key: "Escape" })],
  ["검사 모드 취소", (g) => void (g.guest.debugger as unknown as EventEmitter).emit("message", {}, "Overlay.inspectModeCanceled", {})],
  ["페이지 이동", (g) => g.guest.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false })],
  ["webview 닫힘", (g) => g.destroy()],
  ["연결이 끊김", (g) => g.drop()],
])("%s 뒤에는 고르기가 끝나고 debugger가 떨어져 있다", async (name, act) => {
  const g = fakeGuest();
  const inspector = createInspector(deps(g.guest));
  const done = inspector.pick(host, 2);
  await tick();
  act(g, inspector);
  expect((await done).ok).toBe(false);
  // 닫힌 webview의 연결은 Electron이 함께 없앤다.
  if (name !== "webview 닫힘") expect(g.attached()).toBe(false);
  expect(g.calls).not.toContain("Runtime.callFunctionOn");
});

test.each(["DOM.enable", "Overlay.setInspectMode", "Runtime.callFunctionOn"])("%s가 실패해도 debugger를 떼고, 페이지의 글은 이유에 넣지 않는다", async (method) => {
  const g = fakeGuest();
  g.fail.add(method);
  const done = createInspector(deps(g.guest)).pick(host, 2);
  await tick();
  g.pickNode();
  const reply = await done;
  expect(reply.ok).toBe(false);
  expect(JSON.stringify(reply)).not.toContain("CANARY");
  expect([g.attached(), listening(g.guest)]).toEqual([false, 0]);
});

test("고르는 중 이 컴퓨터 밖으로 옮겨 갔으면 결과를 버린다", async () => {
  const g = fakeGuest();
  const done = createInspector(deps(g.guest)).pick(host, 2);
  await tick();
  g.move("https://example.com/");
  g.pickNode();
  expect(await done).toMatchObject({ ok: false, reason: expect.stringContaining("읽을 수 없습니다") });
  expect(g.attached()).toBe(false);
});

test("이미 다른 도구가 붙어 있으면 이유를 알리고 그 연결을 끊지 않는다", async () => {
  const g = fakeGuest();
  g.occupy();
  expect(await createInspector(deps(g.guest)).pick(host, 2)).toEqual({ ok: false, reason: BUSY });
  expect([g.attached(), g.calls]).toEqual([true, []]);
});

test("다른 곳에서 보낸 취소는 듣지 않고, 같은 화면을 두 번 고르지 않는다", async () => {
  const g = fakeGuest();
  const inspector = createInspector(deps(g.guest));
  const done = inspector.pick(host, 2);
  await tick();
  inspector.cancel({}, 2);
  expect(await inspector.pick(host, 2)).toMatchObject({ ok: false, reason: "이미 고르는 중입니다" });
  expect(g.attached()).toBe(true);
  g.pickNode();
  expect((await done).ok).toBe(true);
});
