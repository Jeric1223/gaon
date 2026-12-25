import { app, BrowserWindow, dialog, ipcMain, Menu, powerSaveBlocker, safeStorage, session, shell, Tray } from "electron";
import path from "node:path";
import { BRAND } from "../shared/brand";
import { installErrorLog } from "../server/log";
import { registerOpenLogs } from "./logs";
import { closeHandler, closeWarning, quitAfter, type Unfinished } from "./closeGuard";
import { menuTemplate } from "./menu";
import { LOCAL_PARTITION, blocksFrameNavigation, canAttachWebview, denyAllPermissions } from "./navigation";
import { isLocalDevUrl } from "../shared/localUrl";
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

// 렌더러가 알려 주는 채팅 상태: 독 배지는 기다리는 채팅 수, 응답 중이거나 목표가 도는 동안은 시스템 잠자기를 막는다(화면은 꺼질 수 있다).
let blocker: number | null = null;
let status = { drafts: 0, responding: 0, goals: 0 };
let quitting = false;
app.on("before-quit", () => (quitting = true));
ipcMain.on("gaon:status", (_e, s: { badge: number; responding: number; goals: number; drafts: number }) => {
  app.setBadgeCount(Number(s?.badge) || 0);
  status = { drafts: Number(s?.drafts) || 0, responding: Number(s?.responding) || 0, goals: Number(s?.goals) || 0 };
  const awake = status.responding > 0 || status.goals > 0;
  if (awake && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
  else if (!awake && blocker !== null) {
    powerSaveBlocker.stop(blocker);
    blocker = null;
  }
});

async function createWindow() {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("OS 키체인을 쓸 수 없어 비밀값을 안전하게 저장할 수 없습니다");
  const userData = app.getPath("userData");
  const server = await startEmbeddedServer({
    packsDirs: [packsDir],
    userPacksDir: path.join(userData, "user-packs"),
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
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      // 파일 탭의 PDF 보기(blob 주소 iframe)는 Chromium 내장 PDF 뷰어를 쓴다. 이 뷰어는 plugins가 켜져야 뜬다.
      plugins: true,
      preload: path.join(import.meta.dirname, "preload.cjs"),
    },
  });
  const unfinished = (): Unfinished => ({ ...status, terminals: server.busyTerminals() });
  const ask = async (o: Electron.MessageBoxOptions) => (await dialog.showMessageBox(win, o)).response === 1;
  const reload = async () => {
    if (await ask(closeWarning("reload", unfinished())!)) win.webContents.reload();
  };
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(() => void reload())));
  // 목표가 돌고 있으면 창을 닫아도 앱은 계속 돈다. 독 아이콘을 누르면 다시 보인다.
  // 그 밖에 창 닫기·종료로 잃는 것이 있으면 먼저 묻는다.
  win.on("close", closeHandler(win, { state: unfinished, quitting: () => quitting, cancelQuit: () => void (quitting = false), quit: () => app.quit(), ask }));
  app.on("activate", () => win.show());
  // 알림을 누르면 숨기거나 최소화한 창을 다시 띄운다.
  ipcMain.on("gaon:show", () => showWindow(win));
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
  // 외부 링크는 앱 안에서 열지 않는다.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
  // browser 위젯의 webview: https만 붙이고, 앱의 preload·Node 권한은 주지 않는다. 새 창은 기본 브라우저로 넘긴다.
  // 브라우저 칸(partition gaon-local)은 이 컴퓨터의 개발 서버만 붙이고, 위젯과 세션을 나눈다.
  denyAllPermissions(session.fromPartition(LOCAL_PARTITION));
  win.webContents.on("will-attach-webview", (e, webPreferences, params) => {
    const local = params.partition === LOCAL_PARTITION;
    if (!canAttachWebview(params.src, params.partition)) return e.preventDefault();
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
    params.partition = local ? LOCAL_PARTITION : "persist:gaon-browser";
  });
  app.on("web-contents-created", (_e, contents) => {
    if (contents.getType() !== "webview") return;
    // 리다이렉트·페이지 이동으로 허용 밖(위젯은 https 아닌 곳, 브라우저 칸은 이 컴퓨터 밖)으로 가는 것을 막는다.
    const partition = contents.session === session.fromPartition(LOCAL_PARTITION) ? LOCAL_PARTITION : undefined;
    const guard = (e: Electron.Event, url: string) => {
      if (!canAttachWebview(url, partition)) e.preventDefault();
    };
    contents.on("will-navigate", (e, url) => guard(e, url));
    contents.on("will-redirect", (e, url) => guard(e, url));
    contents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://") || (partition && isLocalDevUrl(url))) void shell.openExternal(url);
      return { action: "deny" };
    });
  });
  win.webContents.on("will-frame-navigate", (e) => {
    if (blocksFrameNavigation(e.isMainFrame, e.url)) e.preventDefault();
  });
  await win.loadFile(path.join(root, "dist/web/index.html"), { hash: `port=${server.port}&token=${server.token}` });
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
