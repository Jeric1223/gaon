import { expect, test } from "bun:test";
import { cronMatches } from "./cron";

// 2026-11-30은 월요일이다.
const at = (d: number, h: number, m: number) => new Date(2026, 10, d, h, m);

test("cronMatches: 분 시 일 월 요일을 맞춘다", () => {
  expect(cronMatches("30 9 * * *", at(30, 9, 30))).toBe(true);
  expect(cronMatches("30 9 * * *", at(30, 9, 31))).toBe(false);
  expect(cronMatches("* * * * *", at(30, 0, 0))).toBe(true);
  expect(cronMatches("0 9 * * 1", at(30, 9, 0))).toBe(true);
  expect(cronMatches("0 9 * * 1", at(29, 9, 0))).toBe(false);
  expect(cronMatches("0 9 * * 0", at(29, 9, 0))).toBe(true);
  expect(cronMatches("0 9 * * 7", at(29, 9, 0))).toBe(true);
  expect(cronMatches("0 0 1 12 *", new Date(2026, 11, 1, 0, 0))).toBe(true);
});

test("cronMatches: 목록·범위·간격", () => {
  expect(cronMatches("0,30 * * * *", at(30, 5, 30))).toBe(true);
  expect(cronMatches("0,30 * * * *", at(30, 5, 15))).toBe(false);
  expect(cronMatches("0 9-18 * * 1-5", at(30, 18, 0))).toBe(true);
  expect(cronMatches("0 9-18 * * 1-5", at(30, 19, 0))).toBe(false);
  expect(cronMatches("*/15 * * * *", at(30, 1, 45))).toBe(true);
  expect(cronMatches("*/15 * * * *", at(30, 1, 50))).toBe(false);
  expect(cronMatches("10-40/10 * * * *", at(30, 1, 30))).toBe(true);
});

test("cronMatches: 일과 요일을 둘 다 주면 둘 중 하나만 맞아도 된다(표준 cron)", () => {
  expect(cronMatches("0 9 1 * 1", at(30, 9, 0))).toBe(true);
  expect(cronMatches("0 9 1 * 1", new Date(2026, 11, 1, 9, 0))).toBe(true);
  expect(cronMatches("0 9 1 * 1", at(29, 9, 0))).toBe(false);
});

test("cronMatches: 잘못된 식은 맞지 않는 것으로 본다", () => {
  for (const bad of ["", "* * * *", "60 * * * *", "a * * * *", "*/0 * * * *", "5-1 * * * *", "* * * * * *"]) {
    expect(cronMatches(bad, at(30, 9, 0))).toBe(false);
  }
});
