// 앱 창과 webview의 제한. 실제 Electron에서의 동작은 check:ui guard가 본다. 여기서는 위젯 webview의 이동처럼 점검에서 못 만드는 것까지 본다.
import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { APP_OPEN, APPS_PARTITION } from "../shared/webApps";
import { LOCAL_PARTITION } from "./navigation";
import { appWebPreferences, guardWebviews, type GuardDeps } from "./webviewGuard";

function setup() {
  const opened: string[] = [];
  const app = new EventEmitter();
  let hostOpen!: (d: { url: string }) => { action: string };
  const sent: unknown[][] = [];
  const host = Object.assign(new EventEmitter(), { setWindowOpenHandler: (h: typeof hostOpen) => void (hostOpen = h), send: (...a: unknown[]) => void sent.push(a) });
  const sessions = new Map<string, any>();
  const fromPartition = (name: string) => {
    if (!sessions.has(name)) sessions.set(name, { denied: [] as string[], setPermissionRequestHandler: () => sessions.get(name).denied.push("request"), setPermissionCheckHandler: () => sessions.get(name).denied.push("check") });
    return sessions.get(name);
  };
  guardWebviews({ app, win: { webContents: host }, session: { fromPartition }, openExternal: (u: string) => void opened.push(u) } as unknown as GuardDeps);
  const event = () => ({ stopped: false, preventDefault() { this.stopped = true; } });
  const attach = (src: string, partition?: string) => {
    const e = event();
    const prefs: Record<string, unknown> = { preload: "/evil.js", nodeIntegration: true, contextIsolation: false, sandbox: false, webSecurity: false, allowRunningInsecureContent: true };
    host.emit("will-attach-webview", e, prefs, { src, partition });
    return { refused: e.stopped, prefs };
  };
  const contents = (local: boolean, type = "webview") => {
    let open!: (d: { url: string }) => { action: string };
    const c = Object.assign(new EventEmitter(), { getType: () => type, session: fromPartition(local ? LOCAL_PARTITION : "persist:gaon-browser"), setWindowOpenHandler: (h: typeof open) => void (open = h) });
    app.emit("web-contents-created", {}, c);
    const go = (event_: string, url: string) => {
      const e = event();
      c.emit(event_, e, url);
      return e.stopped;
    };
    return { c, go, open: (url: string) => open({ url }) };
  };
  const frame = (url: string, isMainFrame: boolean) => {
    const e = Object.assign(event(), { url, isMainFrame });
    host.emit("will-frame-navigate", e);
    return e.stopped;
  };
  const appContents = (type = "webview") => {
    let open!: (d: { url: string; disposition: string }) => { action: string; overrideBrowserWindowOptions?: any };
    const c = Object.assign(new EventEmitter(), { getType: () => type, session: fromPartition(APPS_PARTITION), setWindowOpenHandler: (h: typeof open) => void (open = h) });
    app.emit("web-contents-created", {}, c);
    const go = (event_: string, url: string) => {
      const e = event();
      c.emit(event_, e, url);
      return e.stopped;
    };
    return { c, go, open: (url: string, disposition = "foreground-tab") => open({ url, disposition }) };
  };
  return { sent, appContents, opened, attach, contents, frame, hostOpen: (url: string) => hostOpen({ url }), sessions };
}

test("앱 창의 설정", () => {
  expect(appWebPreferences("/p.cjs")).toEqual({ contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true, plugins: true, preload: "/p.cjs" });
});

test("붙는 webview는 preload와 Node를 떼고 격리한다. 허용 밖 주소는 붙이지 않는다", () => {
  const s = setup();
  for (const [src, partition] of [["http://localhost:3000/", LOCAL_PARTITION], ["https://example.com/", "persist:gaon-browser"]] as const) {
    const { refused, prefs } = s.attach(src, partition);
    expect(refused).toBe(false);
    expect(prefs).toEqual({ nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false });
  }
  for (const [src, partition] of [["https://example.com/", LOCAL_PARTITION], ["file:///etc/passwd", LOCAL_PARTITION], ["http://localhost:3000/", "persist:gaon-browser"], ["http://example.com/", undefined]] as const) expect(s.attach(src, partition).refused).toBe(true);
  expect(s.sessions.get(LOCAL_PARTITION).denied).toEqual(["request", "check"]);
});

test("이동과 리다이렉트는 브라우저 칸이면 이 컴퓨터, 위젯이면 https만", () => {
  const s = setup();
  const local = s.contents(true);
  const widget = s.contents(false);
  for (const on of ["will-navigate", "will-redirect"]) {
    expect([local.go(on, "http://localhost:3000/a"), local.go(on, "https://example.com/"), local.go(on, "file:///x")]).toEqual([false, true, true]);
    expect([widget.go(on, "https://example.com/"), widget.go(on, "http://localhost:3000/"), widget.go(on, "file:///x")]).toEqual([false, true, true]);
  }
  // webview가 아닌 것(앱 창)에는 걸지 않는다.
  expect(s.contents(true, "window").c.eventNames()).toEqual([]);
});

test("새 창은 앱에 만들지 않고, 허용한 주소만 기본 브라우저로", () => {
  const s = setup();
  const local = s.contents(true);
  const widget = s.contents(false);
  for (const url of ["http://example.com/", "file:///x", "data:text/html,x", "javascript:1"]) expect(local.open(url)).toEqual({ action: "deny" });
  expect(widget.open("http://localhost:3000/")).toEqual({ action: "deny" });
  expect(s.opened).toEqual([]);
  expect([local.open("https://a.example/"), local.open("http://localhost:3000/p"), widget.open("https://b.example/"), s.hostOpen("https://c.example/")]).toEqual(Array(4).fill({ action: "deny" }));
  expect(s.opened).toEqual(["https://a.example/", "http://localhost:3000/p", "https://b.example/", "https://c.example/"]);
});

test("앱 창의 하위 틀은 밖으로 이동하지 못한다", () => {
  const s = setup();
  expect([s.frame("https://evil.example/", false), s.frame("about:srcdoc", false), s.frame("file:///app/index.html", true)]).toEqual([true, false, false]);
});

// main.ts는 Electron 없이 불러올 수 없어 글로 확인한다. 점검(check:ui guard)이 같은 함수를 쓰는 것만으로는 제품이 부르는지 알 수 없다.
test("제품의 앱 창이 이 설정과 제한을 쓴다", async () => {
  const main = await readFile(path.join(import.meta.dirname, "main.ts"), "utf8");
  expect(main).toContain('webPreferences: appWebPreferences(path.join(import.meta.dirname, "preload.cjs")),');
  expect(main).toContain("\n  guardWebviews({ app, win, session, openExternal: (url) => shell.openExternal(url) });\n");
  expect(main.match(/new BrowserWindow\(/g)).toHaveLength(1);
});

test("업무 앱 webview는 https만 붙고, 모르는 partition과 partition 없는 webview는 붙지 않는다", () => {
  const s = setup();
  const ok = s.attach("https://jira.example/", APPS_PARTITION);
  expect(ok.refused).toBe(false);
  expect(ok.prefs).toEqual({ nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false });
  for (const [src, partition] of [["http://jira.example/", APPS_PARTITION], ["file:///x", APPS_PARTITION], ["https://example.com/", undefined], ["https://example.com/", "persist:other"]] as const) expect(s.attach(src, partition).refused).toBe(true);
  expect(s.sessions.get(APPS_PARTITION).denied).toEqual(["request", "check"]);
  expect(s.sessions.get(APPS_PARTITION)).not.toBe(s.sessions.get(LOCAL_PARTITION));
});

test("업무 앱은 webview든 팝업이든 https 밖으로 이동하지 못한다", () => {
  const s = setup();
  for (const type of ["webview", "window"]) {
    const app = s.appContents(type);
    for (const on of ["will-navigate", "will-redirect"]) expect([app.go(on, "https://a.example/"), app.go(on, "http://a.example/"), app.go(on, "file:///x"), app.go(on, "data:text/html,x")]).toEqual([false, true, true, true]);
  }
});

test("업무 앱의 새 창: 로그인 팝업은 앱 안 창, 다른 https는 웹 화면, 그 밖은 막는다", () => {
  const s = setup();
  const app = s.appContents();
  for (const url of ["https://accounts.example/login", "about:blank"]) {
    const popup = app.open(url, "new-window");
    expect(popup.action).toBe("allow");
    expect(popup.overrideBrowserWindowOptions.webPreferences).toEqual({ nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false });
  }
  for (const [url, disposition] of [["http://a.example/", "new-window"], ["file:///x", "new-window"], ["javascript:1", "new-window"], ["about:blank", "foreground-tab"], ["http://a.example/", "foreground-tab"], ["data:text/html,x", "foreground-tab"]] as const) expect(app.open(url, disposition)).toEqual({ action: "deny" });
  expect(s.sent).toEqual([]);
  expect(app.open("https://docs.example/p")).toEqual({ action: "deny" });
  expect(s.sent).toEqual([[APP_OPEN, "https://docs.example/p"]]);
  expect(s.opened).toEqual([]);
});
