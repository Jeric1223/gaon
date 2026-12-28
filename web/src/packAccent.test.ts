import { expect, test } from "bun:test";
import { hslHue, linearRgb } from "./mytheme/color";
import { hueGap } from "./mytheme/extract";
import { modeTokens } from "./mytheme/tokens";
import { packAccent } from "./packAccent";

test("매니페스트에 theme.accent가 있으면 그 색을 쓴다", () => {
  expect(packAccent({ id: "finance", theme: { accent: "#16a34a" } })).toBe("#16a34a");
});

test("accent가 없으면 id로 정한 색을 쓴다. 같은 id는 늘 같은 색, 다른 id는 다른 색", () => {
  expect(packAccent({ id: "finance" })).toBe(packAccent({ id: "finance" }));
  expect(packAccent({ id: "finance" })).not.toBe(packAccent({ id: "fitness" }));
  expect(packAccent({ id: "finance" })).toMatch(/^hsl\(\d+ 60% 62%\)$/);
});

test("id로 정한 색은 가온 색(파랑)·상태색(빨강·주황·초록) 색상 범위를 피한다", () => {
  const ids = ["finance", "fitness", "notes", "travel", "health", "music", "a", "b", "zz", "kakao", "rock-lee", "diet"];
  for (const id of ids) {
    const h = Number(packAccent({ id }).match(/^hsl\((\d+) /)![1]);
    expect(h >= 60 && h <= 95 || h >= 165 && h <= 200 || h >= 295 && h <= 340).toBe(true);
  }
});

test("내 테마를 쓰면 자동 색이 테마 색을 피하고, 팩이 정한 색은 그대로다", () => {
  const ids = Array.from({ length: 200 }, (_, i) => `pack-${i}`);
  for (let h = 0; h < 360; h += 10) {
    const seed = { h, c: 0.15 };
    const { gaon } = modeTokens(seed, "normal", "light");
    const at = hslHue(linearRgb(gaon.l, gaon.c, gaon.h));
    for (const id of ids) {
      const got = Number(packAccent({ id }, seed).match(/^hsl\((\d+) /)![1]);
      expect(hueGap(got, at)).toBeGreaterThanOrEqual(34);
      expect(got >= 60 && got <= 95 || got >= 165 && got <= 340).toBe(true);
    }
  }
  expect(packAccent({ id: "finance", theme: { accent: "#16a34a" } }, { h: 150, c: 0.1 })).toBe("#16a34a");
});
