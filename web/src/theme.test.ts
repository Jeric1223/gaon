import { describe, expect, test } from "bun:test";
import { parseThemePref, resolveTheme } from "./theme";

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
