import { expect, test } from "bun:test";
import { localUrl } from "./localUrl";

test("localUrl: 로컬 개발 서버 주소만, 포트만 적으면 localhost로, 가온 자신의 포트는 막는다", () => {
  expect(localUrl("3000", ["7777"])).toBe("http://localhost:3000/");
  expect(localUrl("localhost:5173/app?x=1", ["7777"])).toBe("http://localhost:5173/app?x=1");
  expect(localUrl("http://127.0.0.1:8080", ["7777"])).toBe("http://127.0.0.1:8080/");
  expect(localUrl("https://[::1]:8443/", ["7777"])).toBe("https://[::1]:8443/");
  expect(localUrl("https://example.com", ["7777"])).toBeNull();
  expect(localUrl("http://localhost.evil.com:3000", ["7777"])).toBeNull();
  expect(localUrl("javascript:alert(1)", ["7777"])).toBeNull();
  expect(localUrl("file:///etc/passwd", ["7777"])).toBeNull();
  expect(localUrl("http://127.0.0.1:7777/", ["7777"])).toBeNull();
  expect(localUrl("", ["7777"])).toBeNull();
  expect(localUrl("localhost:5173", ["7777", "5173"])).toBeNull();
});
