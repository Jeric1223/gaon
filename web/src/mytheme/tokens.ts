import { contrast, fitChroma, linearRgb, type Rgb } from "./color";
import { hueGap, type Seed } from "./extract";

export const STRENGTHS = ["subtle", "normal", "strong"] as const;
export type Strength = (typeof STRENGTHS)[number];
export const STRENGTH_LABEL: Record<Strength, string> = { subtle: "은은하게", normal: "기본", strong: "진하게" };

/** 바탕 중립색의 채도 배수(--tint). 1이 가온 기본이다. */
const TINT: Record<Strength, number> = { subtle: 1, normal: 2.2, strong: 3.6 };

export type Mode = "light" | "dark";
type Ok = [l: number, c: number, h?: number];

// styles.css의 중립 토큰과 같은 값이다(tokens.test.ts가 styles.css와 맞춰 본다). 대비를 계산할 때 쓴다.
export const NEUTRALS: Record<Mode, Record<string, Ok>> = {
  light: { frame: [0.952, 0.011], background: [1, 0, 0], foreground: [0.2, 0.014], card: [1, 0, 0], secondary: [0.966, 0.005], accent: [0.95, 0.008], "muted-foreground": [0.5, 0.016] },
  dark: { frame: [0.15, 0.008], background: [0.19, 0.008], foreground: [0.95, 0.004], card: [0.225, 0.009], secondary: [0.25, 0.009], accent: [0.3, 0.011], "muted-foreground": [0.72, 0.012] },
};
export const BUBBLE_MIX: Record<Mode, number> = { light: 0.07, dark: 0.12 };
/** --gaon 글자가 놓이는 바탕. */
export const SURFACES = ["frame", "background", "card", "secondary"] as const;

export type ModeTokens = { gaon: { l: number; c: number; h: number }; onGaon: { l: number; c: number; h: number }; tint: number };

export function neutral(mode: Mode, name: string, hue: number, tint: number): Rgb {
  const [l, c, h] = NEUTRALS[mode][name]!;
  return linearRgb(l, c * tint, h ?? hue);
}

export function modeTokens(seed: Seed, strength: Strength, mode: Mode): ModeTokens {
  const gray = seed.c === 0;
  const tint = gray ? 0 : TINT[strength];
  const h = seed.h;
  const chroma = gray ? 0 : Math.min(0.19, Math.max(0.08, seed.c));
  const onGaon = mode === "light" ? { l: 1, c: 0, h } : { l: 0.18, c: gray ? 0 : 0.04, h };
  const fg = linearRgb(onGaon.l, onGaon.c, onGaon.h);
  const under = SURFACES.map((n) => neutral(mode, n, h, tint));
  // 라이트는 어둡게, 다크는 밝게 옮겨 가며 대비 4.5:1이 처음 나오는 밝기를 고른다.
  let l = mode === "light" ? 0.5 : 0.74;
  const step = mode === "light" ? -0.005 : 0.005;
  let c = fitChroma(l, chroma, h);
  while (l > 0.2 && l < 0.95 && [fg, ...under].some((u) => contrast(linearRgb(l, c, h), u) < 4.6)) {
    l = Math.round((l + step) * 1000) / 1000;
    c = fitChroma(l, chroma, h);
  }
  return { gaon: { l, c, h }, onGaon, tint };
}

const css = (v: { l: number; c: number; h: number }) => `oklch(${v.l} ${v.c} ${v.h})`;

/** 미리보기와 적용이 함께 쓰는 덮어쓰기 토큰. 성공·경고·오류 색과 터미널 ANSI 색은 건드리지 않는다. */
export function themeVars(seed: Seed, strength: Strength, mode: Mode, hue2?: number): Record<string, string> {
  const t = modeTokens(seed, strength, mode);
  return { "--hue": String(seed.h), ...(hue2 === undefined ? {} : { "--hue2": String(hue2) }), "--tint": String(t.tint), "--gaon": css(t.gaon), "--gaon-foreground": css(t.onGaon) };
}

/** :root를 두 번 적어 styles.css보다 먼저 놓여도 이긴다. index.html이 이 모양만 받아들인다. */
export function themeCss(seed: Seed, strength: Strength, hue2?: number): string {
  const block = (mode: Mode) => Object.entries(themeVars(seed, strength, mode, hue2)).map(([k, v]) => `${k}:${v};`).join("");
  return `:root:root{${block("light")}}:root:root[data-theme="dark"]{${block("dark")}}`;
}

// styles.css의 --ok, --bad, --warn의 OKLCH 색상각.
const STATUS: [label: string, hue: number][] = [["성공(초록)", 150], ["오류(빨강)", 27], ["경고(주황)", 45]];

/** 강조색이 상태색과 헷갈릴 만하면 그 상태 이름들. */
export function similarStatus(seed: Seed): string[] {
  return seed.c === 0 ? [] : STATUS.filter(([, h]) => hueGap(seed.h, h) <= 20).map(([label]) => label);
}

/** 미리보기용: 지금 화면의 테마와 상관없이 그 테마·밝기의 색을 모두 풀어 적는다. */
export function previewColors(seed: Seed, strength: Strength, mode: Mode) {
  const t = modeTokens(seed, strength, mode);
  const of = (name: string) => {
    const [l, c, h] = NEUTRALS[mode][name]!;
    return css({ l, c: Math.round(c * t.tint * 10000) / 10000, h: h ?? seed.h });
  };
  return { frame: of("frame"), background: of("background"), foreground: of("foreground"), muted: of("muted-foreground"), secondary: of("secondary"), gaon: css(t.gaon), onGaon: css(t.onGaon) };
}
