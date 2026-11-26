import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from "electron";
import path from "node:path";
import { BRAND } from "../shared/brand";
import { blocksFrameNavigation } from "./navigation";
import { createKeychainSecretStore } from "./secrets";
import { startEmbeddedServer } from "./serverProcess";

// 이 파일은 dist/main/main.js 로 번들된다. 웹은 dist/web, 팩은 개발 중 ./packs, 패키징 후 resources/packs.
const root = path.resolve(import.meta.dirname, "../..");
const packsDir = app.isPackaged ? path.join(process.resourcesPath, "packs") : path.join(root, "packs");

ipcMain.handle("gaon:pickFolder", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const opts: Electron.OpenDialogOptions = { title: "폴더 열기", properties: ["openDirectory", "createDirectory"] };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : (r.filePaths[0] ?? null);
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
  app.on("before-quit", () => void server.close());

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: BRAND.name,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(import.meta.dirname, "preload.cjs"),
    },
  });
  // 외부 링크는 앱 안에서 열지 않는다.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-frame-navigate", (e) => {
    if (blocksFrameNavigation(e.isMainFrame, e.url)) e.preventDefault();
  });
  await win.loadFile(path.join(root, "dist/web/index.html"), { hash: `port=${server.port}&token=${server.token}` });
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
