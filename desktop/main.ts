import { app, BrowserWindow, dialog, ipcMain, Menu, powerSaveBlocker, safeStorage, session, shell, Tray, webContents, nativeImage, Notification } from "electron";
import path from "node:path";
import { BRAND } from "../shared/brand";
import { installErrorLog } from "../server/log";
import { registerOpenLogs } from "./logs";
import { createActivity } from "./activity";
import { closeHandler, closeWarning, quitAfter, type Unfinished } from "./closeGuard";
import { menuTemplate } from "./menu";
import { interceptZoomKeys, zoomPointed, type ZoomDir } from "./zoom";
import { registerInspect } from "./inspect";
import { registerHandoff } from "./handoff";
import { APPS_PARTITION } from "../shared/webApps";
import { registerPageLog } from "./pageLog";
import { fitPng } from "./capture";
import { registerDockIcon } from "./dockIcon";
import { forwardChatNotifications } from "./chatNotify";
import { readChromeBookmarks } from "./bookmarks";
import { createPickFiles } from "./pickFiles";
import { LOCAL_PARTITION } from "./navigation";
import { appWebPreferences, guardWebviews } from "./webviewGuard";
import { createKeychainSecretStore } from "./secrets";
import { startEmbeddedServer } from "./serverProcess";
import { parseTrayItems, trayMenu, trayTitle, trayTooltip } from "./tray";
import { showWindow } from "./window";

// 이 파일은 dist/main/main.js 로 번들된다. 웹은 dist/web, 팩은 개발 중 ./packs, 패키징 후 resources/packs.
const root = path.resolve(import.meta.dirname, "../..");
const packsDir = app.isPackaged ? path.join(process.resourcesPath, "packs") : path.join(root, "packs");

// 처리되지 않은 오류를 ~/.gaon/logs/에 남긴다(서버도 이 프로세스에서 돈다). 설정에서 그 폴더를 연다.
installErrorLog("desktop", { roots: [root] });
registerOpenLogs(ipcMain, (dir) => shell.openPath(dir));

ipcMain.handle("gaon:pickFolder", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const opts: Electron.OpenDialogOptions = { title: "폴더 열기", properties: ["openDirectory", "createDirectory"] };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : (r.filePaths[0] ?? null);
});

// 응답 중이거나 목표가 도는 동안은 시스템 잠자기를 막는다(화면은 꺼질 수 있다). 독 배지는 창이 센 것을 보인다.
const activity = createActivity({ start: () => powerSaveBlocker.start("prevent-app-suspension"), stop: (id) => powerSaveBlocker.stop(id) });
let quitting = false;
app.on("before-quit", () => (quitting = true));
ipcMain.on("gaon:status", (_e, s: { badge: number; responding: number; drafts: number }) => {
  app.setBadgeCount(Number(s?.badge) || 0);
  activity.fromWindow(s);
});

async function createWindow() {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("OS 키체인을 쓸 수 없어 비밀값을 안전하게 저장할 수 없습니다");
  const userData = app.getPath("userData");
  const server = await startEmbeddedServer({
    packsDirs: [packsDir],
    userPacksDir: path.join(userData, "user-packs"),
    onGoals: activity.fromServer,
    secrets: createKeychainSecretStore({
      encrypt: (s) => safeStorage.encryptString(s),
      decrypt: (b) => safeStorage.decryptString(b),
      file: path.join(userData, "secrets.json"),
    }),
  });
  // 종료를 확인 창에서 취소할 수 있으므로, 창이 모두 닫혀 종료가 확정된 뒤에 닫는다.
  // app.exit는 will-quit을 다시 부르지 않는다.
  app.on("will-quit", quitAfter(() => server.close(), () => app.exit()));

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: BRAND.name,
    webPreferences: appWebPreferences(path.join(import.meta.dirname, "preload.cjs")),
  });
  const unfinished = (): Unfinished => ({ ...activity.state(), terminals: server.busyTerminals() });
  const ask = async (o: Electron.MessageBoxOptions) => (await dialog.showMessageBox(win, o)).response === 1;
  const reload = async () => {
    if (await ask(closeWarning("reload", unfinished())!)) win.webContents.reload();
  };
  const zoom = (dir: ZoomDir) => void zoomPointed(dir, win.webContents, (id) => webContents.fromId(id), () => webContents.getFocusedWebContents());
  interceptZoomKeys(win.webContents, zoom);
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(() => void reload(), zoom)));
  // 목표가 돌고 있으면 창을 닫아도 앱은 계속 돈다. 독 아이콘을 누르면 다시 보인다.
  // 그 밖에 창 닫기·종료로 잃는 것이 있으면 먼저 묻는다.
  win.on("close", closeHandler(win, { state: unfinished, quitting: () => quitting, cancelQuit: () => void (quitting = false), quit: () => app.quit(), ask }));
  app.on("activate", () => win.show());
  // 알림을 누르면 숨기거나 최소화한 창을 다시 띄운다.
  ipcMain.on("gaon:show", (e) => {
    if (e.sender === win.webContents) showWindow(win);
  });
  // 메뉴 막대: 창을 숨겨도 도는 것·기다리는 것을 보여 준다. 고르면 그 채팅을 열기만 하고, 종료는 창 닫기와 같은 확인을 거친다.
  const tray = new Tray(path.join(import.meta.dirname, "trayTemplate.png"));
  const drawTray = (raw: unknown) => {
    const items = parseTrayItems(raw);
    if (!items) return;
    tray.setTitle(trayTitle(items));
    tray.setToolTip(trayTooltip(items));
    tray.setContextMenu(
      Menu.buildFromTemplate(
        trayMenu(items, {
          open: () => showWindow(win),
          quit: () => app.quit(),
          reveal: ({ workspaceId, chatId }) => {
            showWindow(win);
            win.webContents.send("gaon:reveal", { workspaceId, chatId });
          },
        }),
      ),
    );
  };
  drawTray([]);
  ipcMain.on("gaon:tray", (e, raw: unknown) => {
    if (e.sender === win.webContents) drawTray(raw);
  });
  ipcMain.handle("gaon:bookmarks", (e) => (e.sender === win.webContents ? readChromeBookmarks(path.join(app.getPath("appData"), "Google", "Chrome")) : []));
  // "내 테마"의 Dock 아이콘. 앱을 끄면 Finder의 원래 아이콘이 다시 보인다.
  registerDockIcon(ipcMain, {
    host: () => win.webContents,
    fromBuffer: (png) => nativeImage.createFromBuffer(png),
    original: () => nativeImage.createFromPath(path.join(import.meta.dirname, "icon.png")),
    setIcon: (image) => app.dock?.setIcon(image),
  });
  guardWebviews({ app, win, session, openExternal: (url) => shell.openExternal(url) });
  // 구글 챗 알림. 화면을 만들기 전에 걸어야 처음 뜨는 서비스 워커도 잡는다.
  // 누를 때까지 객체를 들고 있지 않으면 클릭이 사라진다.
  const chatAlerts = new Set<Electron.Notification>();
  forwardChatNotifications({
    app,
    session: session.fromPartition(APPS_PARTITION),
    preload: path.join(import.meta.dirname, "chatPreload.cjs"),
    show: (title, body) => {
      const n = new Notification({ title, body });
      chatAlerts.add(n);
      n.on("click", () => {
        chatAlerts.delete(n);
        showWindow(win);
      });
      n.on("close", () => chatAlerts.delete(n));
      n.show();
    },
  });
  // 브라우저 칸의 "요소 고르기". 이 창의 브라우저 칸 webview만 읽는다.
  registerInspect(ipcMain, { host: () => win.webContents, localSession: () => session.fromPartition(LOCAL_PARTITION), fromId: (id) => webContents.fromId(id), fit: fitPng(nativeImage), files: createPickFiles(path.join(app.getPath("home"), BRAND.settingsDir, "tmp", "inspect")) });
  // 업무 앱 화면의 "AI에게 맡기기". 사용자가 고른 요소·글만 이 창에 보낸다. guardWebviews 뒤에 건다(web-contents-created).
  registerHandoff(ipcMain, {
    app,
    host: () => win.webContents,
    appsSession: () => session.fromPartition(APPS_PARTITION),
    fromId: (id) => webContents.fromId(id),
    popup: (items) => Menu.buildFromTemplate(items).popup({ window: win }),
    send: (channel, id, reply) => !win.isDestroyed() && win.webContents.send(channel, id, reply),
  });
  // 브라우저 칸의 콘솔 오류·실패한 요청. 화면에는 수를 알리고, 내용은 누를 때 고르기와 같은 검사를 거쳐 준다.
  registerPageLog(ipcMain, win.webContents, session.fromPartition(LOCAL_PARTITION), { host: () => win.webContents, localSession: () => session.fromPartition(LOCAL_PARTITION), fromId: (id) => webContents.fromId(id), send: (id, counts) => !win.isDestroyed() && win.webContents.send("gaon:pagelog", id, counts) });
  await win.loadFile(path.join(root, "dist/web/index.html"), { hash: `port=${server.port}&token=${server.token}` });
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
