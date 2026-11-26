import type { Widget } from "../../../shared/pack";
import { Source } from "./useSource";

function pick(d: { kind: string; rows?: Record<string, string>[]; value?: unknown }, key: string): string | null {
  if (d.kind === "csv") return d.rows?.at(-1)?.[key] ?? null;
  if (d.kind === "json") {
    let cur = d.value;
    for (const part of key.split(".")) cur = (cur as Record<string, unknown> | null)?.[part];
    return typeof cur === "string" || typeof cur === "number" || typeof cur === "boolean" ? String(cur) : null;
  }
  return null;
}

export function Metric({ widget }: { widget: Extract<Widget, { type: "metric" }> }) {
  return (
    <Source
      source={widget.source}
      render={(d) => {
        const v = pick(d, widget.key);
        return (
          <div className="w-metric">
            <small>{widget.key}</small>
            <b>{v ?? "—"}</b>
          </div>
        );
      }}
    />
  );
}
