import { describe, expect, test } from "bun:test";
import { GRADIENT_AMOUNT, parseGradientAmount, parseThemePref, resolveTheme } from "./theme";

describe("resolveTheme", () => {
  test("직접 고른 값은 시스템 설정과 상관없이 그대로", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
  test("system이면 운영체제 설정을 따른다", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });
});

describe("parseThemePref", () => {
  test("저장된 세 값은 그대로 읽는다", () => {
    expect(parseThemePref("light")).toBe("light");
    expect(parseThemePref("dark")).toBe("dark");
    expect(parseThemePref("system")).toBe("system");
  });
  test("없거나 모르는 값이면 system", () => {
    expect(parseThemePref(null)).toBe("system");
    expect(parseThemePref("blue")).toBe("system");
  });
});

test("그라데이션 진하기는 범위 안의 값만 쓴다", () => {
  expect(parseGradientAmount("35")).toBe(35);
  expect(parseGradientAmount("999")).toBe(GRADIENT_AMOUNT.max);
  expect(parseGradientAmount("0")).toBe(GRADIENT_AMOUNT.min);
  for (const bad of [null, "abc", "50%;}body{"]) expect(parseGradientAmount(bad)).toBe(GRADIENT_AMOUNT.initial);
});
