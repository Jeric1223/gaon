import { ChevronRight } from "lucide-react";
import type { ChatMessage } from "../store";
import { diffExtras, lineDiff, toolDiff, toolLabel, toolSummary, type ToolDiff } from "../tools";

/** 파일 변경 미리보기. 권한 카드와 도구 칩이 같이 쓴다. */
export function Diff({ diff }: { diff: ToolDiff }) {
  return (
    <div className="diff">
      <div className="diff-path">{diff.path}</div>
      {diff.hunks.map((h, i) => (
        <pre key={i} className="diff-hunk">
          {lineDiff(h.before, h.after).map((l, j) => (
            <div key={j} className={l.op === "+" ? "add" : l.op === "-" ? "del" : undefined}>
              {l.op} {l.text}
            </div>
          ))}
        </pre>
      ))}
    </div>
  );
}

/** 도구 입력 본문: 파일 변경이면 Diff(+ Diff에 안 담긴 입력), 아니면 JSON. 입력을 숨기지 않는다. */
export function ToolInput({ name, input }: { name: string; input: unknown }) {
  const diff = toolDiff(name, input);
  if (!diff) return <pre className="tool-input">{JSON.stringify(input, null, 2)}</pre>;
  const extras = diffExtras(name, input);
  return (
    <>
      <Diff diff={diff} />
      {extras && <pre className="tool-input">{JSON.stringify(extras, null, 2)}</pre>}
    </>
  );
}

/** 채팅 안의 도구 호출 한 줄. 입력이 있으면 펼쳐서 볼 수 있다. */
export function ToolChip({ m }: { m: ChatMessage }) {
  const head = (
    <>
      <span className={`tool-dot ${m.status ?? "done"}`} />
      <span className="tool-name">{toolLabel(m.text)}</span>
      <span className="tool-summary">{toolSummary(m.text, m.input)}</span>
      {m.input !== undefined && <ChevronRight className="tool-chev" aria-hidden />}
      {m.sub && (
        <div className="tool-sub">
          ↳ 도구 {m.sub.count}개 · {toolLabel(m.sub.last.name)} {toolSummary(m.sub.last.name, m.sub.last.input)}
        </div>
      )}
    </>
  );
  if (m.input === undefined) return <div className="msg tool">{head}</div>;
  return (
    <details className="msg tool">
      <summary>{head}</summary>
      <ToolInput name={m.text} input={m.input} />
    </details>
  );
}
