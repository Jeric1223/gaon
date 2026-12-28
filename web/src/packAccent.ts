import type { PackManifest } from "../../shared/pack";
import { hslHue, linearRgb } from "./mytheme/color";
import type { Seed } from "./mytheme/extract";
import { currentTheme } from "./mytheme/store";
import { modeTokens } from "./mytheme/tokens";

// id로 정하는 색은 가온 색(파랑, 200~295)과 상태색(빨강·주황·노랑 345~55, 초록 100~165)을 피해 이 세 구간에서만 고른다(PRODUCT.md).
// 색상각을 계산으로 정하므로 hsl() 문자열을 만든다(styles.css 밖 색 리터럴의 유일한 예외).
type Ranges = [number, number][];
const HUES: Ranges = [[60, 95], [165, 200], [295, 340]];
/** 내 테마를 쓰면 파랑 자리가 비므로 상태색이 아닌 곳을 모두 후보로 두고 테마 색 둘레만 뺀다. */
const OPEN: Ranges = [[60, 95], [165, 340]];
const GAP = 35;

function hues(theme: Seed | undefined): Ranges {
  if (!theme) return HUES;
  if (theme.c === 0) return OPEN;
  // 테마의 색상각은 OKLCH라 팩 색과 같은 HSL 색상각으로 옮겨 견준다.
  const { gaon } = modeTokens(theme, "normal", "light");
  const at = hslHue(linearRgb(gaon.l, gaon.c, gaon.h));
  let out = OPEN;
  for (const center of [at - 360, at, at + 360]) {
    out = out.flatMap(([a, b]) => ([[a, Math.min(b, center - GAP)], [Math.max(a, center + GAP), b]] as Ranges).filter(([x, y]) => y > x));
  }
  return out;
}

/** 해시(0~359)를 허용 구간 위의 색상각으로 옮긴다. */
function allowedHue(raw: number, ranges: Ranges): number {
  let x = Math.floor((raw * ranges.reduce((n, [a, b]) => n + b - a, 0)) / 360);
  for (const [a, b] of ranges) {
    if (x <= b - a) return Math.round(a + x);
    x -= b - a;
  }
  return Math.round(ranges[0]![0]);
}

/** 팩의 대표색. 매니페스트 theme.accent(서버가 #rrggbb만 통과시킨다)가 있으면 그것, 없으면 id와 지금 테마로 정한 색. */
export function packAccent(m: Pick<PackManifest, "id" | "theme">, theme: Seed | undefined = currentTheme()?.seed): string {
  return m.theme?.accent ?? `hsl(${allowedHue([...m.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7), hues(theme))} 60% 62%)`;
}
