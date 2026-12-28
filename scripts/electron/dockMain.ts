// check:ui dock의 Electron 메인. 임시 userData의 숨긴 창에서 window.gaon.setDockIcon을 부르고 메인이 Dock에 넘긴 것을 적는다.
import { app, BrowserWindow, ipcMain, nativeImage, type NativeImage } from "electron";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { registerDockIcon } from "../../desktop/dockIcon";
import { appWebPreferences } from "../../desktop/webviewGuard";

const dir = process.env.GAON_CHECK_DIR!;
app.setPath("userData", path.join(dir, "userData"));
app.commandLine.appendSwitch("use-mock-keychain");
app.dock?.hide();

function expect(ok: boolean, what: string): void {
  if (!ok) throw new Error(`확인 실패: ${what}`);
  console.log(`✓ ${what}`);
}

async function check(): Promise<void> {
  const host = path.join(dir, "host.html");
  writeFileSync(host, "<!doctype html><meta charset=utf-8><body>host");
  const webPreferences = appWebPreferences(path.join(dir, "preload.cjs"));
  const win = new BrowserWindow({ show: false, webPreferences });
  const other = new BrowserWindow({ show: false, webPreferences });
  await Promise.all([win, other].map((w) => w.loadURL(pathToFileURL(host).href)));

  const set: NativeImage[] = [];
  const original = nativeImage.createFromPath(process.env.GAON_ICON!);
  registerDockIcon(ipcMain, {
    host: () => win.webContents,
    fromBuffer: (png) => nativeImage.createFromBuffer(png),
    original: () => original,
    // 진짜 Dock API까지 부른다(이 점검 앱은 Dock에서 숨겨져 있다).
    setIcon: (image) => {
      app.dock?.setIcon(image);
      set.push(image);
    },
  });
  const png = (size: number) => `(() => { const c = document.createElement('canvas'); c.width = c.height = ${size}; const g = c.getContext('2d'); g.fillStyle = '#8b3fd1'; g.fillRect(0, 0, ${size}, ${size}); return c.toDataURL('image/png'); })()`;
  const send = (w: BrowserWindow, value: string) => w.webContents.executeJavaScript(`void window.gaon.setDockIcon(${value})`);
  /** 보낸 것은 순서대로 오므로, 잠깐 기다리면 앞의 값은 모두 처리됐다. */
  const settle = () => new Promise((r) => setTimeout(r, 300));

  await send(win, png(256));
  await settle();
  expect(set.length === 1 && set[0]!.getSize().width === 256, "적용: 256px PNG가 Dock API에 넘어감");

  await send(win, "null");
  await settle();
  expect(set.length === 2 && set[1] === original && !original.isEmpty(), "기본 복귀: 원래 아이콘이 읽혀 Dock API에 넘어감");

  for (const bad of [png(512), "'data:image/svg+xml;base64,PHN2Zy8+'", "'data:image/png;base64,AAAA'", "'/etc/passwd'", "42", "({})", "undefined"]) await send(win, bad);
  await settle();
  expect(set.length === 2, "크기·형식이 틀린 값 7가지는 거부됨");

  await send(other, png(256));
  await send(other, "null");
  await settle();
  expect(set.length === 2, "앱 창이 아닌 곳에서 보낸 것은 무시함");
}

app.whenReady().then(check).then(
  () => app.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    app.exit(1);
  },
);
