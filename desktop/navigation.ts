import { isLocalDevUrl } from "../shared/localUrl";
import { APPS_PARTITION, isHttps } from "../shared/webApps";

// CSP는 프레임 자신의 이동(location = "https://…?d=비밀")을 막지 못한다.
// 하위 프레임(=custom 위젯 iframe)은 srcdoc·blank 외의 주소로 못 가게 해 조회한 데이터가 URL로 새지 않게 한다.
export function blocksFrameNavigation(isMainFrame: boolean, url: string): boolean {
  return !isMainFrame && url !== "about:srcdoc" && url !== "about:blank";
}

/** 브라우저 칸(로컬 개발 서버 보기)의 webview partition. 팩 browser 위젯(persist:gaon-browser)과 세션을 나눈다. */
export const LOCAL_PARTITION = "gaon-local";
/** 팩 browser 위젯의 webview partition. */
export const WIDGET_PARTITION = "persist:gaon-browser";
/** webview가 쓸 수 있는 세션. 그 밖의 이름·이름 없음은 붙이지 않는다(기본 세션에 붙는 것을 막는다). */
export const WEBVIEW_PARTITIONS: readonly string[] = [LOCAL_PARTITION, WIDGET_PARTITION, APPS_PARTITION];

/**
 * webview는 https 주소만 붙인다(file:·javascript: 등은 막는다). 출처 허용 여부는 팩 network 검증이 맡는다.
 * 브라우저 칸(partition gaon-local)만 이 컴퓨터의 개발 서버(http 포함)를 붙인다. 업무 앱 화면은 https만.
 */
export function canAttachWebview(src: string, partition?: string): boolean {
  if (partition === LOCAL_PARTITION) return isLocalDevUrl(src);
  if (partition === APPS_PARTITION) return isHttps(src);
  return src.startsWith("https://");
}

type PermissionSession = Pick<Electron.Session, "setPermissionRequestHandler" | "setPermissionCheckHandler">;

/** 알림을 허용하는 업무 앱 주소. 그 밖의 권한과 주소는 모두 거절한다. */
const NOTIFY_ORIGINS: readonly string[] = ["https://chat.google.com"];

export function allowAppNotifications(ses: PermissionSession): void {
  const ok = (permission: unknown, url: unknown) => permission === "notifications" && typeof url === "string" && NOTIFY_ORIGINS.includes(URL.parse(url)?.origin ?? "");
  ses.setPermissionRequestHandler((_wc, permission, cb, details) => cb(ok(permission, details?.requestingUrl)));
  ses.setPermissionCheckHandler((_wc, permission, origin) => ok(permission, origin));
}

/** Electron은 권한(카메라·마이크·위치·알림 등)을 기본으로 허락한다. 브라우저 칸 세션은 모두 거절한다. */
export function denyAllPermissions(ses: PermissionSession): void {
  ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
}
