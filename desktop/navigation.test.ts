import { expect, test } from "bun:test";
import { APPS_PARTITION } from "../shared/webApps";
import { LOCAL_PARTITION, WEBVIEW_PARTITIONS, WIDGET_PARTITION, allowAppNotifications, blocksFrameNavigation, canAttachWebview, denyAllPermissions } from "./navigation";
import { isLocalDevUrl } from "../shared/localUrl";

test("위젯 iframe이 외부 주소로 이동하는 것은 막는다", () => {
  expect(blocksFrameNavigation(false, "https://evil.example/?d=secret")).toBe(true);
  expect(blocksFrameNavigation(false, "file:///etc/passwd")).toBe(true);
});

test("srcdoc·blank로 그리는 것과 메인 프레임은 막지 않는다", () => {
  expect(blocksFrameNavigation(false, "about:srcdoc")).toBe(false);
  expect(blocksFrameNavigation(false, "about:blank")).toBe(false);
  expect(blocksFrameNavigation(true, "file:///app/dist/web/index.html")).toBe(false);
});

test("webview는 https 주소만 붙일 수 있다", () => {
  expect(canAttachWebview("https://chat.google.com/")).toBe(true);
  expect(canAttachWebview("http://chat.google.com/")).toBe(false);
  expect(canAttachWebview("file:///etc/passwd")).toBe(false);
  expect(canAttachWebview("javascript:alert(1)")).toBe(false);
  expect(canAttachWebview("")).toBe(false);
});

test("브라우저 칸(gaon-local)의 webview만 이 컴퓨터의 개발 서버(http 포함)를 붙인다", () => {
  expect(canAttachWebview("http://localhost:3000/", LOCAL_PARTITION)).toBe(true);
  expect(canAttachWebview("http://127.0.0.1:8080/x", LOCAL_PARTITION)).toBe(true);
  expect(canAttachWebview("http://[::1]:5000/", LOCAL_PARTITION)).toBe(true);
  expect(canAttachWebview("http://localhost:3000/")).toBe(false);
  expect(canAttachWebview("http://localhost.evil.com/", LOCAL_PARTITION)).toBe(false);
  expect(canAttachWebview("file:///etc/passwd", LOCAL_PARTITION)).toBe(false);
  expect(isLocalDevUrl("https://example.com/")).toBe(false);
  expect(isLocalDevUrl("http://localhost:3000/")).toBe(true);
});

test("브라우저 칸 세션은 카메라·마이크·위치 등 권한 요청을 모두 거절한다", () => {
  let request: ((wc: unknown, p: string, cb: (ok: boolean) => void) => void) | undefined;
  let check: ((...a: unknown[]) => boolean) | undefined;
  const fake = { setPermissionRequestHandler: (h: typeof request) => (request = h), setPermissionCheckHandler: (h: typeof check) => (check = h) };
  denyAllPermissions(fake as unknown as Parameters<typeof denyAllPermissions>[0]);
  const answers: boolean[] = [];
  request!(null, "media", (ok) => answers.push(ok));
  request!(null, "geolocation", (ok) => answers.push(ok));
  expect(answers).toEqual([false, false]);
  expect(check!(null, "notifications")).toBe(false);
});

test("업무 앱·브라우저 칸·위젯의 세션 이름은 서로 다르고, 업무 앱은 https만 붙인다", () => {
  expect(new Set([APPS_PARTITION, LOCAL_PARTITION, WIDGET_PARTITION]).size).toBe(3);
  expect([...WEBVIEW_PARTITIONS].sort()).toEqual([LOCAL_PARTITION, APPS_PARTITION, WIDGET_PARTITION].sort());
  expect(APPS_PARTITION.startsWith("persist:")).toBe(true);
  expect(canAttachWebview("https://jira.example/", APPS_PARTITION)).toBe(true);
  for (const url of ["http://jira.example/", "http://localhost:3000/", "file:///etc/passwd", "data:text/html,x", "javascript:1", "https://", ""]) expect(canAttachWebview(url, APPS_PARTITION)).toBe(false);
});

test("업무 앱은 구글 챗 주소의 알림만 허용한다", () => {
  let request!: (wc: unknown, permission: string, cb: (ok: boolean) => void, details: { requestingUrl: string }) => void;
  let check!: (wc: unknown, permission: string, origin: string) => boolean;
  allowAppNotifications({ setPermissionRequestHandler: (h: typeof request) => (request = h), setPermissionCheckHandler: (h: typeof check) => (check = h) } as unknown as Parameters<typeof allowAppNotifications>[0]);
  const asked = (permission: string, url: string) => {
    let got = false;
    request(null, permission, (ok) => (got = ok), { requestingUrl: url });
    return got;
  };
  expect(asked("notifications", "https://chat.google.com/room/1")).toBe(true);
  expect(check(null, "notifications", "https://chat.google.com/")).toBe(true);
  for (const [permission, url] of [["media", "https://chat.google.com/"], ["notifications", "https://jira.example/"], ["notifications", "https://chat.google.com.evil.example/"], ["notifications", "http://chat.google.com/"], ["notifications", ""]] as const) {
    expect(asked(permission, url)).toBe(false);
    expect(check(null, permission, url)).toBe(false);
  }
});
