import type { Widget } from "../../../shared/pack";
import { Source } from "./useSource";

export function Chart({ widget }: { widget: Extract<Widget, { type: "chart" }> }) {
  return (
    <Source
      source={widget.source}
      render={(d) => {
        if (d.kind !== "csv") return <div className="w-state">차트는 csv 소스만 지원합니다</div>;
        const pts = d.rows.map((r) => ({ x: r[widget.x] ?? "", y: Number(r[widget.y]) })).filter((p) => Number.isFinite(p.y));
        if (pts.length === 0) return <div className="w-state">그릴 수 있는 숫자 데이터가 없습니다</div>;
        const ys = pts.map((p) => p.y);
        const [lo, hi] = [Math.min(...ys), Math.max(...ys)];
        const W = 480, H = 160;
        const sx = (i: number) => (pts.length === 1 ? W / 2 : (i / (pts.length - 1)) * W);
        const sy = (y: number) => (hi === lo ? H / 2 : H - ((y - lo) / (hi - lo)) * H);
        return (
          <figure className="w-chart">
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${widget.y} 추이`}>
              <polyline fill="none" stroke="currentColor" strokeWidth="2" points={pts.map((p, i) => `${sx(i)},${sy(p.y)}`).join(" ")} />
            </svg>
            <figcaption>{pts[0]!.x} → {pts.at(-1)!.x} · {widget.y} {lo}~{hi}</figcaption>
          </figure>
        );
      }}
    />
  );
}
