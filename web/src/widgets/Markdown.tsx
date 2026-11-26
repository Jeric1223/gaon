import type { Widget } from "../../../shared/pack";
import { Source } from "./useSource";

// React가 텍스트를 이스케이프하므로 HTML 주입 없이 제목·목록·문단만 그린다.
export function Markdown({ widget }: { widget: Extract<Widget, { type: "markdown" }> }) {
  return (
    <Source
      source={widget.source}
      render={(d) =>
        d.kind !== "md" ? (
          <div className="w-state">마크다운 파일이 아닙니다</div>
        ) : (
          <div className="w-md">
            {d.text.split(/\r?\n/).map((line, i) => {
              const h = /^(#{1,6})\s+(.*)$/.exec(line);
              if (h) return <b key={i} className={`h${h[1]!.length}`}>{h[2]}</b>;
              if (/^\s*[-*]\s+/.test(line)) return <li key={i}>{line.replace(/^\s*[-*]\s+/, "")}</li>;
              return line.trim() ? <p key={i}>{line}</p> : null;
            })}
          </div>
        )
      }
    />
  );
}
