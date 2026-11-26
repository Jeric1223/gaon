import { expect, test } from "bun:test";
import { BRAND } from "./brand";

test("서버 포트는 7777, 웹 포트는 5173", () => {
  expect(BRAND.serverPort).toBe(7777);
  expect(BRAND.webPort).toBe(5173);
});

test("settingsDir은 점으로 시작한다", () => {
  expect(BRAND.settingsDir.startsWith(".")).toBe(true);
});

test("tokenHeader는 x-로 시작하는 소문자다", () => {
  expect(BRAND.tokenHeader.startsWith("x-")).toBe(true);
  expect(BRAND.tokenHeader).toBe(BRAND.tokenHeader.toLowerCase());
});
