import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { contrast, linearRgb, oklchOf, type Rgb } from "./color";
import { BUBBLE_MIX, modeTokens, neutral, NEUTRALS, similarStatus, STRENGTHS, themeCss, themeVars, type Mode } from "./tokens";

const hex = (v: string) => oklchOf(...([1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) as [number, number, number]));

/** 브라우저의 color-mix(in oklab)와 같은 섞기. */
function mix(a: { l: number; c: number; h: number }, b: { l: number; c: number; h: number }, p: number): Rgb {
  const ab = (v: { c: number; h: number }) => [v.c * Math.cos((v.h * Math.PI) / 180), v.c * Math.sin((v.h * Math.PI) / 180)] as const;
  const x = ab(a)[0] * p + ab(b)[0] * (1 - p);
  const y = ab(a)[1] * p + ab(b)[1] * (1 - p);
  return linearRgb(a.l * p + b.l * (1 - p), Math.hypot(x, y), (Math.atan2(y, x) * 180) / Math.PI);
}

test("NEUTRALS는 styles.css의 중립 토큰과 같다", () => {
  const css = readFileSync(join(import.meta.dir, "..", "styles.css"), "utf8");
  const blocks: Record<Mode, string> = {
    light: css.slice(css.indexOf("\n:root {"), css.indexOf(':root[data-theme="dark"]')),
    dark: css.slice(css.indexOf(':root[data-theme="dark"]')),
  };
  for (const mode of ["light", "dark"] as const) {
    for (const [name, [l, c, h]] of Object.entries(NEUTRALS[mode])) {
      const want = h === 0 ? "#fff" : `oklch(${l} calc(${c} * var(--tint)) var(--hue))`;
      expect(blocks[mode]).toContain(`--${name}: ${want};`);
    }
  }
});

test("모든 색상각·밝기·물드는 정도에서 글자 대비가 4.5:1 이상이다", () => {
  const seeds = [...Array.from({ length: 36 }, (_, i) => i * 10).flatMap((h) => [{ h, c: 0.19 }, { h, c: 0.04 }]), { h: 0, c: 0 }];
  const low: string[] = [];
  let checked = 0;
  for (const seed of seeds) for (const strength of STRENGTHS) for (const mode of ["light", "dark"] as const) {
    const t = modeTokens(seed, strength, mode);
    const gaon = linearRgb(t.gaon.l, t.gaon.c, t.gaon.h);
    const at = (n: string) => neutral(mode, n, seed.h, t.tint);
    const [sl, sc] = NEUTRALS[mode].secondary!;
    const bubble = mix(t.gaon, { l: sl, c: sc * t.tint, h: seed.h }, BUBBLE_MIX[mode]);
    const pairs: [string, Rgb, Rgb][] = [
      ["gaon 위 글자", linearRgb(t.onGaon.l, t.onGaon.c, t.onGaon.h), gaon],
      ...["frame", "background", "card", "secondary", "accent"].map((s): [string, Rgb, Rgb] => [`${s} 위 gaon`, gaon, at(s)]),
      ...["frame", "background", "card", "secondary", "accent"].flatMap((s): [string, Rgb, Rgb][] => [
        [`${s} 본문`, at("foreground"), at(s)],
        [`${s} 보조`, at("muted-foreground"), at(s)],
      ]),
      ["말풍선 본문", at("foreground"), bubble],
    ];
    for (const [name, a, b] of pairs) {
      checked++;
      const r = contrast(a, b);
      if (r < 4.5) low.push(`${seed.h}/${seed.c}/${strength}/${mode} ${name} ${r.toFixed(2)}`);
    }
  }
  expect(low).toEqual([]);
  // (색상각 36 × 채도 2 + 무채색 1) × 3단계 × 라이트·다크 × 조합 17
  expect(checked).toBe(73 * 3 * 2 * 17);
});

test("무채색 씨앗은 바탕도 강조색도 무채색이다", () => {
  const v = themeVars({ h: 0, c: 0 }, "strong", "light");
  expect(v["--tint"]).toBe("0");
  expect(v["--gaon"]).toMatch(/^oklch\([\d.]+ 0 0\)$/);
});

test("덮어쓰는 것은 색상각·물드는 정도·강조색뿐이다", () => {
  const names = [...themeCss({ h: 30, c: 0.1 }, "normal").matchAll(/(--[\w-]+):/g)].map((m) => m[1]);
  expect([...new Set(names)]).toEqual(["--hue", "--tint", "--gaon", "--gaon-foreground"]);
});

test("상태색과 비슷한 강조색을 알린다", () => {
  expect(similarStatus({ h: hex("#dc2626").h, c: 0.1 })).toContain("오류(빨강)");
  expect(similarStatus({ h: hex("#15803d").h, c: 0.1 })).toEqual(["성공(초록)"]);
  expect(similarStatus({ h: 262, c: 0.1 })).toEqual([]);
  expect(similarStatus({ h: 27, c: 0 })).toEqual([]);
});

test("두 번째 색이 있으면 --hue2도 덮어쓴다", () => {
  expect(themeVars({ h: 30, c: 0.1 }, "normal", "light", 200)["--hue2"]).toBe("200");
  expect(themeCss({ h: 30, c: 0.1 }, "normal", 200).match(/--hue2:200;/g)).toHaveLength(2);
});

test("배경 그라데이션 끝 색 위에서도 틀 글자 대비가 4.5:1 이상이다", () => {
  const css = readFileSync(join(import.meta.dir, "..", "styles.css"), "utf8");
  const glows = [...css.matchAll(/--frame-glow: oklch\(([\d.]+) calc\(([\d.]+) \* min\(var\(--tint\), ([\d.]+)\)\) var\(--hue2\)\);/g)];
  expect(glows).toHaveLength(2);
  const low: string[] = [];
  for (const [i, mode] of (["light", "dark"] as const).entries()) {
    const [l, c, cap] = glows[i]!.slice(1).map(Number) as [number, number, number];
    for (let hue = 0; hue < 360; hue += 10) for (const strength of STRENGTHS) {
      const t = modeTokens({ h: hue, c: 0.19 }, strength, mode);
      for (let hue2 = 0; hue2 < 360; hue2 += 10) {
        const glow = linearRgb(l, c * Math.min(t.tint, cap), hue2);
        const texts = { 본문: neutral(mode, "foreground", hue, t.tint), 보조: neutral(mode, "muted-foreground", hue, t.tint), gaon: linearRgb(t.gaon.l, t.gaon.c, t.gaon.h) };
        for (const [name, color] of Object.entries(texts)) if (contrast(color, glow) < 4.5) low.push(`${hue}/${hue2}/${strength}/${mode} ${name} ${contrast(color, glow).toFixed(2)}`);
      }
    }
  }
  expect(low).toEqual([]);
});
