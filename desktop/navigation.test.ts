import { expect, test } from "bun:test";
import { LOCAL_PARTITION, blocksFrameNavigation, canAttachWebview } from "./navigation";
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
