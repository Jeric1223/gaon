import { useEffect, useMemo, useRef, useState } from "react";
import type { DbCell } from "../../../../shared/protocol";
import { columnWidths, columnWindow, ROW_HEIGHT, rowWindow } from "../../db/grid";

/** 결과 표. 행이 많아도 보이는 행과 칸만 그린다. 이어 받으면 rows는 같은 배열이라 길이를 함께 받아 다시 그린다. */
export function ResultGrid({ columns, rows }: { columns: string[]; rows: DbCell[][] }) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, width: 800, height: 400 });
  // 너비는 처음 받은 행으로 정하고 이어 받아도 바꾸지 않는다(보던 자리가 움직이지 않게).
  const widths = useMemo(() => columnWidths(columns, rows), [columns]);
  const lefts = useMemo(() => widths.reduce((a, w) => [...a, a.at(-1)! + w], [0]), [widths]);
  useEffect(() => {
    const el = box.current!;
    const read = () => setView({ top: el.scrollTop, left: el.scrollLeft, width: el.clientWidth, height: el.clientHeight });
    read();
    el.addEventListener("scroll", read, { passive: true });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", read);
      ro.disconnect();
    };
  }, []);
  const number = Math.max(40, String(rows.length).length * 8 + 16);
  const w = rowWindow(view.top, Math.max(0, view.height - ROW_HEIGHT), rows.length);
  const c = columnWindow(lefts, view.left, view.width);
  const shown = columns.slice(c.from, c.to).map((_, i) => c.from + i);
  const width = number + lefts.at(-1)!;
  return (
    <div ref={box} className="db-grid" role="table" aria-label="결과" aria-rowcount={rows.length + 1} aria-colcount={columns.length} tabIndex={0}>
      <div className="db-grid-head" role="row" style={{ width, height: ROW_HEIGHT }}>
        <span className="db-grid-number" style={{ width: number }} />
        {shown.map((i) => <span key={i} role="columnheader" aria-colindex={i + 1} style={{ left: number + lefts[i]!, width: widths[i] }} title={columns[i]}>{columns[i]}</span>)}
      </div>
      <div style={{ width, height: w.height, position: "relative" }}>
        {rows.slice(w.from, w.to).map((row, n) => (
          <div key={w.from + n} role="row" aria-rowindex={w.from + n + 2} className="db-grid-row" style={{ top: w.top + n * ROW_HEIGHT, width, height: ROW_HEIGHT }}>
            <span className="db-grid-number" style={{ width: number }}>{w.from + n + 1}</span>
            {shown.map((i) => (
              <span key={i} role="cell" aria-colindex={i + 1} style={{ left: number + lefts[i]!, width: widths[i] }} title={row[i]?.slice(0, 2000)} data-null={row[i] === null || undefined}>
                {row[i] === null ? "NULL" : row[i]!.slice(0, 500)}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
