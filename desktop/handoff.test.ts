// 어느 화면을 읽을 수 있는지, 이동·취소 때 결과를 버리는지, 끝나면 debugger가 떨어지는지. 가짜 webContents로 본다.
import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { checkApp, createHandoff, EMPTY, pageKey, registerHandoff, type HandoffDeps, type RegisterDeps } from "./handoff";
import type { Guest } from "./inspect";

const host = {};
const apps = {};

function fakeGuest(more: Partial<{ type: string; url: string; host: unknown; session: unknown }> = {}) {
  const calls: string[] = [];
  let attached = false;
  let url = more.url ?? "https://a.example/room?t=CANARY";
  let text = "고른 글";
  let parent: string | undefined = "parent";
  const debuggerFake = Object.assign(new EventEmitter(), {
    isAttached: () => attached,
    attach: () => void ((attached = true), calls.push("attach")),
    detach: () => void ((attached = false), calls.push("detach")),
    sendCommand: async (method: string, params?: any, session?: string) => {
      calls.push(session ? `${session}:${method}` : method);
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "f" } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (method === "DOM.resolveNode") return { object: { objectId: "o" } };
      if (method === "Runtime.callFunctionOn")
        return params.returnByValue ? { result: { value: { text: params.objectId === "o" ? text : "바깥까지 " + text, links: [], cut: false, canWiden: true } } } : { result: { objectId: parent } };
      return {};
    },
  });
  const guest = Object.assign(new EventEmitter(), {
    id: 2,
    getType: () => more.type ?? "webview",
    getURL: () => url,
    isDestroyed: () => false,
    hostWebContents: "host" in more ? more.host : host,
    session: "session" in more ? more.session : apps,
    debugger: debuggerFake,
  });
  return {
    guest: guest as unknown as Guest & EventEmitter,
    calls,
    attached: () => attached,
    occupy: () => (attached = true),
    move: (to: string) => (url = to),
    empty: () => (text = ""),
    top: () => (parent = undefined),
    message: (method: string, params: object, session = "") => debuggerFake.emit("message", {}, method, params, session),
  };
}
const deps = (guest: Guest): HandoffDeps => ({ host: () => host, appsSession: () => apps, fromId: (id) => (id === 2 ? guest : undefined) });
const tick = () => new Promise((r) => setTimeout(r, 0));
const listening = (g: EventEmitter) => ["destroyed", "render-process-gone", "did-start-navigation", "before-input-event"].reduce((n, e) => n + g.listenerCount(e), 0);
const node = { backendNodeId: 7 };

test("업무 앱 세션의 https webview만 읽는다", async () => {
  const ok = fakeGuest();
  expect(checkApp(deps(ok.guest), host, 2)).toBe(ok.guest);
  for (const bad of [fakeGuest({ session: {} }), fakeGuest({ host: {} }), fakeGuest({ type: "window" }), fakeGuest({ url: "http://localhost:3000/" }), fakeGuest({ url: "file:///x" })]) {
    expect(checkApp(deps(bad.guest), host, 2)).toBeUndefined();
    expect(await createHandoff(deps(bad.guest)).pick(host, 2)).toMatchObject({ ok: false });
    expect(bad.calls).toEqual([]);
  }
  expect(checkApp(deps(ok.guest), {}, 2)).toBeUndefined();
  for (const id of [99, "2", 2.5, undefined]) expect(checkApp(deps(ok.guest), host, id)).toBeUndefined();
});

test("남이 붙인 debugger는 건드리지 않는다", async () => {
  const g = fakeGuest();
  g.occupy();
  expect(await createHandoff(deps(g.guest)).pick(host, 2)).toMatchObject({ ok: false });
  expect(g.calls).toEqual([]);
  expect(g.attached()).toBe(true);
});

test("고른 글을 주소를 가려 돌려주고, 상자를 닫을 때까지 범위를 넓힐 수 있다", async () => {
  const g = fakeGuest();
  const handoff = createHandoff(deps(g.guest));
  const picking = handoff.pick(host, 2);
  await tick();
  g.message("Overlay.inspectNodeRequested", node);
  const got = await picking;
  expect(got).toMatchObject({ ok: true, item: { text: "고른 글", url: "https://a.example/room?t=…", pageKey: pageKey("https://a.example/room?t=other") } });
  // 누르기 전에는 바깥을 읽지 않는다.
  expect(g.calls.filter((c) => c === "Runtime.callFunctionOn")).toHaveLength(1);
  expect(await handoff.widen(host, 2)).toMatchObject({ ok: true, item: { text: "바깥까지 고른 글" } });
  g.top();
  expect(await handoff.widen(host, 2)).toMatchObject({ ok: false });
  expect(await handoff.widen({}, 2)).toMatchObject({ ok: false });
  handoff.cancel(host, 2);
  expect(g.attached()).toBe(false);
  expect(listening(g.guest)).toBe(0);
});

test("다른 출처 iframe은 따로 붙어 고른다. iframe이 아닌 대상은 붙지 않는다", async () => {
  const g = fakeGuest();
  const picking = createHandoff(deps(g.guest)).pick(host, 2);
  await tick();
  g.message("Target.attachedToTarget", { sessionId: "w", targetInfo: { type: "service_worker" } });
  g.message("Target.attachedToTarget", { sessionId: "f", targetInfo: { type: "iframe" } });
  await tick();
  g.message("Overlay.inspectNodeRequested", node, "f");
  expect(await picking).toMatchObject({ ok: true });
  expect(g.calls).toContain("f:Overlay.setInspectMode");
  expect(g.calls).toContain("f:DOM.resolveNode");
  expect(g.calls.some((c) => c.startsWith("w:"))).toBe(false);
});

test("이동·방 바꾸기·Esc·취소·닫힘·죽음은 결과를 버린다", async () => {
  const stops: ((g: ReturnType<typeof fakeGuest>, h: ReturnType<typeof createHandoff>) => void)[] = [
    (g) => g.guest.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: "https://b.example/" }),
    (g) => g.guest.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true, url: "https://a.example/other" }),
    (g) => g.guest.emit("before-input-event", { preventDefault: () => {} }, { type: "keyDown", key: "Escape" }),
    (g) => g.message("Overlay.inspectModeCanceled", {}),
    (_g, h) => h.cancel(host, 2),
    (g) => g.guest.emit("destroyed"),
    (g) => g.guest.emit("render-process-gone"),
  ];
  for (const stop of stops) {
    const g = fakeGuest();
    const handoff = createHandoff(deps(g.guest));
    const picking = handoff.pick(host, 2);
    await tick();
    stop(g, handoff);
    g.message("Overlay.inspectNodeRequested", node);
    expect(await picking).toMatchObject({ ok: false });
    expect(g.attached()).toBe(false);
    expect(listening(g.guest)).toBe(0);
  }
});

test("읽는 사이 주소가 바뀌었으면 버린다. 글이 없으면 드래그를 안내한다", async () => {
  const moved = fakeGuest();
  const a = createHandoff(deps(moved.guest)).pick(host, 2);
  await tick();
  moved.move("https://a.example/other");
  moved.message("Overlay.inspectNodeRequested", node);
  expect(await a).toMatchObject({ ok: false });
  const blank = fakeGuest();
  blank.empty();
  const b = createHandoff(deps(blank.guest)).pick(host, 2);
  await tick();
  blank.message("Overlay.inspectNodeRequested", node);
  expect(await b).toEqual({ ok: false, reason: EMPTY });
  expect(blank.attached()).toBe(false);
});

const frame = (found: unknown = false) => ({ executeJavaScript: async () => found });

test("드래그한 글은 메뉴에서 맡기기를 눌러야 보내고, 입력 칸·다른 세션의 글은 메뉴도 띄우지 않는다", async () => {
  const g = fakeGuest();
  const app = new EventEmitter();
  const menus: { label: string; click(): void }[][] = [];
  const sent: unknown[][] = [];
  const handlers: string[] = [];
  registerHandoff(
    { handle: (c) => void handlers.push(c), on: (c) => void handlers.push(c) },
    { ...deps(g.guest), app: app as unknown as RegisterDeps["app"], popup: (items) => void menus.push(items), send: (...a) => void sent.push(a) },
  );
  app.emit("web-contents-created", {}, g.guest);
  g.guest.emit("context-menu", {}, { selectionText: "비밀", isEditable: true, frame: frame() });
  g.guest.emit("context-menu", {}, { selectionText: "  ", isEditable: false, frame: frame() });
  expect(menus).toEqual([]);
  g.guest.emit("context-menu", {}, { selectionText: " 드래그한 글 ", isEditable: false, frame: frame() });
  expect(menus[0]!.map((m) => m.label)).toEqual(["AI에게 맡기기"]);
  expect(sent).toEqual([]);
  menus[0]![0]!.click();
  await tick();
  expect(sent).toMatchObject([["gaon:handoff:selection", 2, { ok: true, item: { text: "드래그한 글", canWiden: false } }]]);
  expect(handlers).toEqual(["gaon:handoff:pick", "gaon:handoff:widen", "gaon:handoff:cancel"]);
  const other = fakeGuest({ session: {} });
  Object.assign(other.guest, { id: 3 });
  app.emit("web-contents-created", {}, other.guest);
  other.guest.emit("context-menu", {}, { selectionText: "글", isEditable: false, frame: frame() });
  expect(menus).toHaveLength(1);
  // 선택이 쓰던 답장에 걸쳤거나 확인하지 못하면 글을 보내지 않고 이유만 알린다.
  const broken = { executeJavaScript: async () => Promise.reject(new Error("gone")) };
  for (const from of [frame(true), frame(null), broken, null]) {
    sent.length = 0;
    g.guest.emit("context-menu", {}, { selectionText: "CANARY", isEditable: false, frame: from });
    menus.at(-1)![0]!.click();
    await tick();
    expect(sent).toMatchObject([["gaon:handoff:selection", 2, { ok: false, reason: expect.any(String) }]]);
    expect(JSON.stringify(sent)).not.toContain("CANARY");
  }
});
