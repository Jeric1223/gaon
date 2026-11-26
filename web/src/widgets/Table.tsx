import type { Widget } from "../../../shared/pack";
import { Source } from "./useSource";

export function Table({ widget }: { widget: Extract<Widget, { type: "table" }> }) {
  const source = widget.table ? `${widget.source}#${widget.table}` : widget.source;
  return (
    <Source
      source={source}
      render={(d) => {
        if (d.kind !== "table" && d.kind !== "csv") return <div className="w-state">표로 읽을 수 없는 소스입니다</div>;
        if (d.rows.length === 0) return <div className="w-state">{d.kind === "table" && d.reason ? d.reason : "데이터 없음"}</div>;
        const cols = Object.keys(d.rows[0]!);
        return (
          <table className="w-table">
            <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{d.rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c}>{r[c]}</td>)}</tr>)}</tbody>
          </table>
        );
      }}
    />
  );
}
