// OKLCH ↔ sRGB와 WCAG 대비. 계수는 Björn Ottosson의 OKLab 정의를 따른다.

export type Rgb = [number, number, number]; // 선형 sRGB 0~1

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** 0~255 sRGB를 OKLCH로. */
export function oklchOf(r: number, g: number, b: number): { l: number; c: number; h: number } {
  const [lr, lg, lb] = [toLinear(r / 255), toLinear(g / 255), toLinear(b / 255)];
  const x = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const y = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const z = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * x + 0.793617785 * y - 0.0040720468 * z;
  const a = 1.9779984951 * x - 2.428592205 * y + 0.4505937099 * z;
  const bb = 0.0259040371 * x + 0.7827717662 * y - 0.808675766 * z;
  return { l: L, c: Math.hypot(a, bb), h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360 };
}

/** 선형 sRGB. 색역 밖이면 0~1을 벗어난 값이 나온다. */
export function linearRgb(l: number, c: number, h: number): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ];
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** 색역 안에 드는 가장 큰 채도. 브라우저가 잘라 내는 방식에 대비값이 흔들리지 않게 미리 줄인다. */
export function fitChroma(l: number, c: number, h: number): number {
  for (let v = c; v > 0; v -= 0.002) {
    if (linearRgb(l, v, h).every((x) => x >= -0.0005 && x <= 1.0005)) return Math.round(v * 1000) / 1000;
  }
  return 0;
}

export function contrast(a: Rgb, b: Rgb): number {
  const lum = ([r, g, bl]: Rgb) => 0.2126 * clamp(r) + 0.7152 * clamp(g) + 0.0722 * clamp(bl);
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** 0~255 sRGB로 본 HSL 색상각. 팩 색(HSL)과 견줄 때 쓴다. */
export function hslHue([r, g, b]: Rgb): number {
  const gamma = (v: number) => (clamp(v) <= 0.0031308 ? 12.92 * clamp(v) : 1.055 * clamp(v) ** (1 / 2.4) - 0.055);
  const [x, y, z] = [gamma(r), gamma(g), gamma(b)];
  const max = Math.max(x, y, z);
  const d = max - Math.min(x, y, z);
  if (!d) return 0;
  const h = max === x ? (y - z) / d : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return (h * 60 + 360) % 360;
}
