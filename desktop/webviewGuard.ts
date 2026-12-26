// 앱 창과 그 안의 webview에 거는 제한. 제품(main.ts)과 check:ui guard가 같은 것을 쓴다.
import type { App, BrowserWindow, Session, WebPreferences } from "electron";
import { isLocalDevUrl } from "../shared/localUrl";
import { LOCAL_PARTITION, blocksFrameNavigation, canAttachWebview, denyAllPermissions } from "./navigation";

export const appWebPreferences = (preload: string): WebPreferences => ({
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webviewTag: true,
  // 파일 탭의 PDF 보기(blob 주소 iframe)는 Chromium 내장 PDF 뷰어를 쓴다. 이 뷰어는 plugins가 켜져야 뜬다.
  plugins: true,
  preload,
});

export interface GuardDeps {
  app: Pick<App, "on">;
  win: Pick<BrowserWindow, "webContents">;
  session: { fromPartition(partition: string): Session };
  openExternal(url: string): unknown;
}

export function guardWebviews({ app, win, session, openExternal }: GuardDeps): void {
  // 외부 링크는 앱 안에서 열지 않는다.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void openExternal(url);
    return { action: "deny" };
  });
  // browser 위젯의 webview: https만 붙이고, 앱의 preload·Node 권한은 주지 않는다. 새 창은 기본 브라우저로 넘긴다.
  // 브라우저 칸(partition gaon-local)은 이 컴퓨터의 개발 서버만 붙이고, 위젯과 세션을 나눈다.
  denyAllPermissions(session.fromPartition(LOCAL_PARTITION));
  win.webContents.on("will-attach-webview", (e, webPreferences, params) => {
    const local = params.partition === LOCAL_PARTITION;
    if (!canAttachWebview(params.src!, params.partition)) return e.preventDefault();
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
    const guard = (e: { preventDefault(): void }, url: string) => {
      if (!canAttachWebview(url, partition)) e.preventDefault();
    };
    contents.on("will-navigate", (e, url) => guard(e, url));
    contents.on("will-redirect", (e, url) => guard(e, url));
    contents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://") || (partition && isLocalDevUrl(url))) void openExternal(url);
      return { action: "deny" };
    });
  });
  win.webContents.on("will-frame-navigate", (e) => {
    if (blocksFrameNavigation(e.isMainFrame, e.url)) e.preventDefault();
  });
}
