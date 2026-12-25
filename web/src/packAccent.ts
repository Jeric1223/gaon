import type { PackManifest } from "../../shared/pack";

// id로 정하는 색은 가온 색(파랑, 200~295)과 상태색(빨강·주황·노랑 345~55, 초록 100~165)을 피해 이 세 구간에서만 고른다(PRODUCT.md).
// 색상각을 계산으로 정하므로 hsl() 문자열을 만든다(styles.css 밖 색 리터럴의 유일한 예외).
const HUES: [number, number][] = [[60, 95], [165, 200], [295, 340]];
const SPAN = HUES.reduce((n, [a, b]) => n + b - a, 0);

/** 해시(0~359)를 허용 구간 위의 색상각으로 옮긴다. */
function allowedHue(raw: number): number {
  let x = Math.floor((raw * SPAN) / 360);
  for (const [a, b] of HUES) {
    if (x <= b - a) return a + x;
    x -= b - a;
  }
  return HUES[0][0];
}

/** 팩의 대표색. 매니페스트 theme.accent(서버가 #rrggbb만 통과시킨다)가 있으면 그것, 없으면 id로 정한 고정색. */
export function packAccent(m: Pick<PackManifest, "id" | "theme">): string {
  return m.theme?.accent ?? `hsl(${allowedHue([...m.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7))} 60% 62%)`;
}
