import { oklchOf } from "./color";

/** 이미지에서 가져오는 것은 색상각과 채도뿐이다. 밝기는 tokens.ts가 정한다. c=0이면 무채색. */
export type Seed = { h: number; c: number };

const BIN = 10;

/** RGBA 픽셀에서 대표색 후보를 많이 쓰인 순서로 최대 3개. 유채색이 거의 없으면 무채색 하나. 보이는 픽셀이 없으면 []. */
export function extractSeeds(data: Uint8ClampedArray): Seed[] {
  const bins = Array.from({ length: 360 / BIN }, () => ({ n: 0, x: 0, y: 0, c: 0 }));
  let visible = 0;
  let colored = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    visible++;
    const { l, c, h } = oklchOf(data[i]!, data[i + 1]!, data[i + 2]!);
    // 흰색·검정·회색에 가까운 픽셀은 색을 대표하지 않는다.
    if (l > 0.95 || l < 0.2 || c < 0.04) continue;
    colored++;
    const bin = bins[Math.floor(h / BIN) % bins.length]!;
    bin.n++;
    bin.x += Math.cos((h * Math.PI) / 180);
    bin.y += Math.sin((h * Math.PI) / 180);
    bin.c += c;
  }
  if (!visible) return [];
  if (colored < visible * 0.02) return [{ h: 0, c: 0 }];

  const near = (i: number) => [-1, 0, 1].map((d) => bins[(i + d + bins.length) % bins.length]!);
  const peaks = bins
    .map((_, i) => ({ i, n: near(i).reduce((s, b) => s + b.n, 0), own: bins[i]!.n }))
    .sort((a, b) => b.n - a.n || b.own - a.own);
  const seeds: Seed[] = [];
  for (const p of peaks) {
    if (seeds.length === 3 || p.n < colored * 0.05) break;
    const group = near(p.i);
    const x = group.reduce((s, b) => s + b.x, 0);
    const y = group.reduce((s, b) => s + b.y, 0);
    const h = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360) % 360;
    // 이미 고른 색과 비슷하면 후보로 다시 내지 않는다.
    if (seeds.some((s) => hueGap(s.h, h) < 30)) continue;
    const c = group.reduce((s, b) => s + b.c, 0) / p.n;
    seeds.push({ h, c: Math.round(c * 1000) / 1000 });
  }
  return seeds;
}

export function hueGap(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}
