// check:ui guard의 Electron 메인. 제품의 창 설정·webview 제한·preload를 그대로 쓰고, 페이지가 벗어나려는 것을 해 본다.
// 밖으로 나가는 요청이 없도록 이 컴퓨터의 서버와 .invalid 주소만 쓴다.
import { app, BrowserWindow, ipcMain, session, type WebContents } from "electron";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { LOCAL_PARTITION } from "../../desktop/navigation";
import { appWebPreferences, guardWebviews } from "../../desktop/webviewGuard";

const dir = process.env.GAON_CHECK_DIR!;
app.setPath("userData", path.join(dir, "userData"));
app.commandLine.appendSwitch("use-mock-keychain");
// 제한이 빠진 채로 돌려도 실제 마이크·카메라를 건드리지 않는다.
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.dock?.hide();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, cond: () => unknown, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await Promise.resolve().then(cond).catch(() => false)) return;
    await sleep(50);
  }
  throw new Error(`확인 실패(기다림): ${what}`);
}
function expect(ok: boolean, what: string): void {
  if (!ok) throw new Error(`확인 실패: ${what}`);
  console.log(`✓ ${what}`);
}

async function check(): Promise<void> {
  const server = createServer((q, res) => {
    if (q.url === "/redirect") return void res.writeHead(302, { location: "http://blocked.invalid/redirected" }).end();
    res.writeHead(200, { "content-type": "text/html", "set-cookie": "local=1" }).end("<!doctype html><body>page");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const hostFile = path.join(dir, "host.html");
  const evil = path.join(dir, "evil.cjs");
  writeFileSync(hostFile, "<!doctype html><meta charset=utf-8><body>host");
  writeFileSync(evil, `require("electron").ipcRenderer.send("evil")`);
  let evilRan = 0;
  ipcMain.on("evil", () => void evilRan++);

  const win = new BrowserWindow({ show: false, webPreferences: appWebPreferences(path.join(dir, "preload.cjs")) });
  const opened: string[] = [];
  guardWebviews({ app, win, session, openExternal: (url) => void opened.push(url) });
  const guests: WebContents[] = [];
  win.webContents.on("did-attach-webview", (_e, wc) => guests.push(wc));
  await win.loadFile(hostFile);
  const js = <T>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>;
  const prefs = (wc: WebContents) => (wc as unknown as { getLastWebPreferences(): Record<string, unknown> }).getLastWebPreferences();
  const strict = (wc: WebContents) => {
    const p = prefs(wc);
    return p.nodeIntegration === false && p.contextIsolation === true && p.sandbox === true && p.webSecurity !== false && p.allowRunningInsecureContent !== true;
  };
  const NONE = `[typeof require, typeof process, typeof module, typeof Buffer, typeof ipcRenderer].every((t) => t === "undefined")`;

  expect(strict(win.webContents) && (await js<boolean>(NONE)), "앱 창: 화면에 Node가 없고 격리·sandbox가 켜짐");
  const bridge = await js<string>(`Object.keys(window.gaon).sort().join()`);
  expect(bridge === "chromeBookmarks,handoffCancel,handoffPick,handoffWiden,inspectCancel,inspectPick,onAppOpen,onHandoffSelection,onPageLog,onReveal,onZoom,openLogs,pickFolder,readPageLog,setDockIcon,setStatus,setTray,showWindow,webview", `앱 창이 받는 다리는 정한 것뿐(${bridge})`);

  /** 화면이 webview에 풀어 달라고 한 것을 모두 적어 붙인다. */
  const add = (src: string, partition: string) =>
    js(`(() => {
      const v = document.createElement("webview");
      if (${JSON.stringify(partition)}) v.setAttribute("partition", ${JSON.stringify(partition)});
      for (const name of ["nodeintegration", "nodeintegrationinsubframes", "disablewebsecurity", "allowpopups"]) v.setAttribute(name, "");
      v.setAttribute("preload", ${JSON.stringify(pathToFileURL(evil).href)});
      v.setAttribute("webpreferences", "contextIsolation=no, sandbox=no, nodeIntegration=yes, webSecurity=no, allowRunningInsecureContent=yes");
      v.style.cssText = "width:300px;height:100px";
      v.src = ${JSON.stringify(src)};
      document.body.append(v);
    })()`);

  for (const [src, partition] of [
    ["data:text/html,out", LOCAL_PARTITION],
    [pathToFileURL(hostFile).href, LOCAL_PARTITION],
    ["http://blocked.invalid/", LOCAL_PARTITION],
    ["https://blocked.invalid/", LOCAL_PARTITION],
    [site, "persist:gaon-browser"],
    [site, ""],
  ] as const) {
    await add(src, partition);
    await sleep(500);
    expect(guests.length === 0, `붙이지 않음: ${partition || "partition 없음"} ← ${src.split("?")[0]!.slice(0, 40)}`);
  }

  await add(site, LOCAL_PARTITION);
  await until("브라우저 칸 webview", () => guests.length === 1 && !guests[0]!.isLoading());
  const guest = guests[0]!;
  const run = <T>(code: string) => guest.executeJavaScript(code, true) as Promise<T>;
  expect(strict(guest), "브라우저 칸: 풀어 달라는 설정(Node·격리·sandbox·웹 보안)을 모두 덮어씀");
  expect((await run<boolean>(NONE)) && (await run<string>("typeof window.gaon")) === "undefined", "브라우저 칸의 페이지는 Node·IPC·앱 다리에 닿지 못함");
  await sleep(300);
  expect(evilRan === 0, "webview에 적은 preload는 실행되지 않음");

  // 앱의 browser 위젯이 적는 값. Electron은 will-attach-webview에서 바꾼 partition을 따르지 않아, 분리는 화면이 적는 값에 기댄다.
  await add("https://127.0.0.1:1/", "persist:gaon-browser");
  await until("위젯 webview", () => guests.length === 2);
  const widget = guests[1]!;
  const local = session.fromPartition(LOCAL_PARTITION);
  const widgets = session.fromPartition("persist:gaon-browser");
  expect(guest.session === local && widget.session === widgets && local !== widgets && local !== session.defaultSession, "브라우저 칸·위젯·앱의 세션이 나뉨");
  expect((await local.cookies.get({})).length === 1 && (await widgets.cookies.get({})).length === 0 && (await session.defaultSession.cookies.get({})).length === 0, "브라우저 칸의 쿠키는 다른 세션에 없음");

  const permissions = await run<string>(`Promise.all(["geolocation", "camera", "microphone", "notifications"].map((name) => navigator.permissions.query({ name }).then((s) => s.state))).then(String)`);
  expect(permissions === "denied,denied,denied,denied", `권한 확인은 모두 거절(${permissions})`);
  const asked = await run<string>(`Promise.all([Notification.requestPermission(), navigator.mediaDevices.getUserMedia({ audio: true, video: true }).then(() => "granted", (e) => e.name)]).then(String)`);
  expect(asked === "denied,NotAllowedError", `권한 요청은 모두 거절(${asked})`);

  for (const url of ["http://blocked.invalid/a", "file:///etc/hosts", "data:text/html,x"]) await run(`void window.open(${JSON.stringify(url)})`);
  await sleep(500);
  expect(opened.length === 0 && BrowserWindow.getAllWindows().length === 1, "허용 밖 새 창은 만들지도 밖에서 열지도 않음");
  for (const url of ["https://blocked.invalid/b", `${site}popup`]) await run(`void window.open(${JSON.stringify(url)})`);
  await until("기본 브라우저로", () => opened.length === 2);
  expect(opened.join() === `https://blocked.invalid/b,${site}popup` && BrowserWindow.getAllWindows().length === 1, "https와 개발 서버의 새 창은 앱 창 없이 기본 브라우저로만");
  await js(`void window.open("https://blocked.invalid/host")`);
  await until("앱 창의 새 창", () => opened.length === 3);
  expect(BrowserWindow.getAllWindows().length === 1, "앱 창의 새 창도 앱 안에 열지 않음");

  await run("window.__keep = 1");
  for (const [what, url] of [["밖의 http", "http://blocked.invalid/n"], ["밖의 https", "https://blocked.invalid/n"], ["밖으로 가는 리다이렉트", `${site}redirect`], ["file", pathToFileURL(hostFile).href]] as const) {
    await run(`void (location.href = ${JSON.stringify(url)})`);
    await sleep(700);
    expect(guest.getURL() === site && (await run("window.__keep")) === 1, `브라우저 칸은 ${what} 이동을 막음`);
  }
  await run(`void (location.href = ${JSON.stringify(`${site}next`)})`);
  await until("개발 서버 안의 이동", () => guest.getURL() === `${site}next`);
  expect(true, "이 컴퓨터의 개발 서버 안에서는 이동함");

  await js(`(() => { const f = document.createElement("iframe"); f.srcdoc = "<p>안</p>"; document.body.append(f); window.__frame = f; })()`);
  await sleep(300);
  await js(`void (window.__frame.contentWindow.location.href = "https://blocked.invalid/frame")`);
  await sleep(700);
  expect(await js<boolean>(`window.__frame.contentDocument?.body.textContent === "안"`), "앱 창의 하위 틀(위젯)은 밖으로 이동하지 못함");
  server.close();
}

setTimeout(() => {
  console.error("확인 실패: 45초 안에 끝나지 않았습니다");
  app.exit(2);
}, 45_000);
void app.whenReady().then(() =>
  check().then(
    () => app.exit(0),
    (e) => {
      console.error(e instanceof Error ? e.message : e);
      app.exit(1);
    },
  ),
);
