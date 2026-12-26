// 출처: ruri(MIT, justin06lee) web/src/components/Diff.tsx의 줄 번호 계산(numbersFor)과 줄 구조를 고쳐 씀. 접기 머리는 빼고 Git 패널 안에 맞췄다.
import { Fragment, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { FileDiff } from "../../../shared/protocol";
import type { DiffComment } from "../review";
import type { DiffRow } from "../quote";
import { Tip } from "./Tip";

/** 줄마다 붙일 번호: 지운 줄은 이전 쪽, 나머지는 새 쪽 번호. */
function numbersFor(hunk: FileDiff["hunks"][number]) {
  let oldLine = hunk.oldStart;
  let newLine = hunk.newStart;
  return hunk.lines.map((line) => (line.kind === "del" ? oldLine++ : line.kind === "add" ? newLine++ : (oldLine++, newLine++)));
}

type Spot = Pick<DiffComment, "line" | "side" | "code">;

function CommentEditor({ onSave, onCancel }: { onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  const save = () => (text.trim() ? onSave(text.trim()) : onCancel());
  return (
    <div className="diff-comment-edit">
      <textarea
        autoFocus
        rows={2}
        value={text}
        placeholder="이 줄에 대한 코멘트 (Enter 추가, Shift+Enter 줄바꿈, Esc 취소)"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") onCancel();
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            save();
          }
        }}
      />
      <div className="row">
        <button onClick={save}>추가</button>
        <button className="secondary" onClick={onCancel}>취소</button>
      </div>
    </div>
  );
}

/** comments·onAdd를 넘기면 줄 번호를 눌러 코멘트를 달 수 있다. */
export function DiffView({ diff, comments, onAdd, onRemove, onQuote, discard }: { diff: FileDiff; comments?: DiffComment[]; onAdd?: (spot: Spot & { text: string }) => void; onRemove?: (id: string) => void; onQuote?: (rows: DiffRow[]) => void; discard?: { label: string; staged?: number[]; onPick: (hunk: number) => void } }) {
  const [editing, setEditing] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const quote = useRef(onQuote);
  quote.current = onQuote;
  // ⌘L: 이 diff 안에서 마우스로 고른 줄을 채팅 입력창에 넣는다. 고른 글이 걸친 줄을 통째로 쓴다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!quote.current || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "l" || e.shiftKey || e.altKey) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !body.current?.contains(sel.anchorNode)) return;
      const rows = [...body.current.querySelectorAll<HTMLElement>(".diff-line")]
        .filter((el) => sel.containsNode(el, true))
        .map((el): DiffRow => ({ line: Number(el.dataset.line), kind: el.dataset.kind as DiffRow["kind"], text: el.dataset.text ?? "" }));
      if (!rows.length) return;
      e.preventDefault();
      quote.current(rows);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="diff-body" ref={body}>
      {diff.hunks.map((hunk, h) => {
        const nums = numbersFor(hunk);
        return (
          <div className="diff-hunk" key={h}>
            {discard && (
              <div className="diff-hunk-act">
                {discard.staged?.includes(h) ? <span>올린 변경과 겹쳐 버릴 수 없습니다. 먼저 내리세요</span> : <button onClick={() => discard.onPick(h)}>{discard.label}</button>}
              </div>
            )}
            {hunk.lines.map((line, i) => {
              const spot: Spot = { line: nums[i]!, side: line.kind === "del" ? "old" : "new", code: line.text };
              const key = `${spot.side}:${spot.line}`;
              const here = comments?.filter((c) => c.side === spot.side && c.line === spot.line) ?? [];
              return (
                <Fragment key={i}>
                  <div className={`diff-line ${line.kind}`} data-line={nums[i]} data-kind={line.kind} data-text={line.text}>
                    {onAdd ? (
                      <Tip label="이 줄에 코멘트">
                        <button className="diff-n" onClick={() => setEditing(editing === key ? null : key)}>
                          {nums[i]}
                        </button>
                      </Tip>
                    ) : (
                      <span className="diff-n">{nums[i]}</span>
                    )}
                    <span className="diff-sign">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</span>
                    <span className="diff-text">{line.text || " "}</span>
                  </div>
                  {here.map((c) => (
                    <div className="diff-comment" key={c.id}>
                      <span>{c.text}</span>
                      {onRemove && (
                        <Tip label="코멘트 지우기">
                          <button className="diff-comment-x" aria-label="코멘트 지우기" onClick={() => onRemove(c.id)}>
                            <X className="size-3.5" />
                          </button>
                        </Tip>
                      )}
                    </div>
                  ))}
                  {editing === key && onAdd && (
                    <CommentEditor
                      onCancel={() => setEditing(null)}
                      onSave={(text) => {
                        onAdd({ ...spot, text });
                        setEditing(null);
                      }}
                    />
                  )}
                </Fragment>
              );
            })}
          </div>
        );
      })}
      {diff.truncated && <div className="diff-more">너무 길어 뒷부분은 생략했습니다</div>}
    </div>
  );
}
