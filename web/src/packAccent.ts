import type { PackManifest } from "../../shared/pack";

/** 팩의 대표색. 매니페스트 theme.accent(서버가 #rrggbb만 통과시킨다)가 있으면 그것, 없으면 id로 정한 고정색. */
export function packAccent(m: Pick<PackManifest, "id" | "theme">): string {
  return m.theme?.accent ?? `hsl(${[...m.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)} 60% 62%)`;
}
