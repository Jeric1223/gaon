// 앱 창과 그 안의 webview에 거는 제한. 제품(main.ts)과 check:ui guard가 같은 것을 쓴다.
import type { App, BrowserWindow, Session, WebContents, WebPreferences } from "electron";
import { isLocalDevUrl } from "../shared/localUrl";
import { APP_OPEN, APPS_PARTITION, isHttps } from "../shared/webApps";
import { LOCAL_PARTITION, WEBVIEW_PARTITIONS, blocksFrameNavigation, canAttachWebview, allowAppNotifications, denyAllPermissions } from "./navigation";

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

/**
 * 업무 앱 화면과 거기서 연 팝업에 거는 제한. https 밖으로 가지 못한다.
 * 크기를 정해 연 창(로그인 팝업)은 같은 세션의 앱 안 창으로, 그 밖의 https 새 창은 "웹" 화면으로, 나머지는 막는다.
 */
function guardApp(contents: WebContents, win: GuardDeps["win"]): void {
  const guard = (e: { preventDefault(): void }, url: string) => {
    if (!isHttps(url)) e.preventDefault();
  };
  contents.on("will-navigate", (e, url) => guard(e, url));
  contents.on("will-redirect", (e, url) => guard(e, url));
  contents.setWindowOpenHandler(({ url, disposition }) => {
    // about:blank 팝업은 연 쪽이 주소를 넣는다. 그 이동은 위의 will-navigate가 본다.
    if (disposition === "new-window" && (url === "about:blank" || isHttps(url)))
      return { action: "allow", overrideBrowserWindowOptions: { parent: win as BrowserWindow, autoHideMenuBar: true, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false } } };
    if (isHttps(url)) win.webContents.send(APP_OPEN, url);
    return { action: "deny" };
  });
  // 팝업 제목은 페이지가 아니라 지금 주소의 도메인을 보인다(앱 안에서 가짜 로그인 창을 알아볼 수 있게).
  contents.on("did-create-window", (popup) => {
    const title = () => popup.setTitle(URL.parse(popup.webContents.getURL())?.host ?? "");
    popup.on("page-title-updated", (e) => {
      e.preventDefault();
      title();
    });
    popup.webContents.on("did-navigate", title);
  });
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
  allowAppNotifications(session.fromPartition(APPS_PARTITION));
  win.webContents.on("will-attach-webview", (e, webPreferences, params) => {
    // Electron은 여기서 바꾼 partition을 따르지 않으므로, 아는 이름이 아니면 붙이지 않는다.
    if (!WEBVIEW_PARTITIONS.includes(params.partition!) || !canAttachWebview(params.src!, params.partition)) return e.preventDefault();
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
  });
  app.on("web-contents-created", (_e, contents) => {
    // 업무 앱은 webview와 팝업(type window) 모두 세션으로 알아본다.
    if (contents.session === session.fromPartition(APPS_PARTITION)) return guardApp(contents, win);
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
