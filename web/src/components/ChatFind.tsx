import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { matchesIn } from "../chatFind";
import type { ChatMessage } from "../store";

const BLOCK = "p, li, pre, div, summary, th, td, blockquote";
/** 시각·버튼·그림처럼 대화 내용이 아닌 것. 도구의 파일 경로(.diff-path)는 버튼이어도 내용이다. */
const SKIP = "button:not(.diff-path), time, .md-codehead, svg, style";

/** 화면에 그려진 대화에서 찾는다. 접힌 도구 줄의 입력도 DOM에 있어 함께 찾는다. */
function findRanges(root: HTMLElement, query: string): Range[] {
  const out: Range[] = [];
  for (const msg of root.querySelectorAll(".msg")) {
    const groups: Text[][] = [];
    let block: Element | null = null;
    const walker = document.createTreeWalker(msg, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      const parent = n.parentElement!;
      if (parent.closest(SKIP)) continue;
      const own = parent.closest(BLOCK);
      if (own !== block) groups.push([]);
      block = own;
      groups.at(-1)!.push(n);
    }
    for (const nodes of groups) {
      for (const m of matchesIn(nodes.map((n) => n.data), query)) {
        const range = document.createRange();
        range.setStart(nodes[m.start[0]]!, m.start[1]);
        range.setEnd(nodes[m.end[0]]!, m.end[1]);
        out.push(range);
      }
    }
  }
  return out;
}

/** 접힌 곳을 펼치고, 찾은 글이 가운데 오게 대화와 그 안의 스크롤 상자(긴 코드 등)를 옮긴다. */
function reveal(range: Range, root: HTMLElement): void {
  for (let el = range.startContainer.parentElement; el && el !== root; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement) el.open = true;
  }
  for (let el = range.startContainer.parentElement; el && root.contains(el); el = el.parentElement) {
    const tall = el.scrollHeight > el.clientHeight + 1;
    const wide = el.scrollWidth > el.clientWidth + 1;
    if (!tall && !wide) continue;
    const at = range.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    // 확대한 채팅은 화면 좌표와 스크롤 좌표의 배율이 다르다.
    const scale = box.height / el.offsetHeight || 1;
    const style = getComputedStyle(el);
    if (tall && /auto|scroll/.test(style.overflowY)) el.scrollTop += (at.top + at.height / 2 - box.top - box.height / 2) / scale;
    if (wide && /auto|scroll/.test(style.overflowX) && (at.left < box.left || at.right > box.right)) el.scrollLeft += (at.left - box.left - box.width / 2) / scale;
  }
}

/** 칸마다 따로 열 수 있으므로 강조는 이름 둘을 같이 쓰고, 칸마다 자기 것만 넣고 뺀다. */
function highlight(name: string): Highlight | undefined {
  if (typeof CSS === "undefined" || !CSS.highlights) return undefined;
  let h = CSS.highlights.get(name);
  if (!h) CSS.highlights.set(name, (h = new Highlight()));
  return h;
}

function paint(name: string, ranges: Range[]): () => void {
  const h = highlight(name);
  ranges.forEach((r) => h?.add(r));
  return () => ranges.forEach((r) => h?.delete(r));
}

/** 대화 안에서 찾기(⌘F). 가장 최근 것부터 보여 주고 Enter는 위로, ⇧Enter는 아래로 간다. */
export function ChatFind({ list, messages, focusKey, onMove, onClose }: {
  list: RefObject<HTMLDivElement | null>;
  messages: ChatMessage[];
  /** 열려 있는데 ⌘F를 다시 누르면 바뀐다. */
  focusKey: number;
  /** 찾은 곳으로 옮기기 직전. 새 글을 따라 내려가지 않게 한다. */
  onMove: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [ranges, setRanges] = useState<Range[]>([]);
  /** 끝에서 몇 번째인지(0이 가장 최근). */
  const [back, setBack] = useState(0);
  /** 누를 때만 그 자리로 옮긴다. 새 글이 와서 다시 찾을 때는 읽던 곳을 두어야 한다. */
  const [move, setMove] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const index = ranges.length ? ranges.length - 1 - Math.min(back, ranges.length - 1) : -1;
  const current = ranges[index];
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusKey]);
  useEffect(() => setRanges(list.current && query ? findRanges(list.current, query) : []), [query, messages]);
  useEffect(() => paint("chat-find", ranges), [ranges]);
  useEffect(() => (current ? paint("chat-find-current", [current]) : undefined), [current]);
  const moved = useRef(0);
  useEffect(() => {
    if (!current || !list.current || moved.current === move) return;
    moved.current = move;
    onMove();
    reveal(current, list.current);
  }, [current, move]);
  const step = (dir: 1 | -1) => {
    if (!ranges.length) return;
    setBack((b) => (Math.min(b, ranges.length - 1) + dir + ranges.length) % ranges.length);
    setMove((m) => m + 1);
  };
  return (
    <div className="chat-find" role="search">
      <input
        ref={input}
        aria-label="대화에서 찾기"
        placeholder="대화에서 찾기"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setBack(0);
          setMove((m) => m + 1);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          }
        }}
      />
      <span className="chat-find-count" role="status">{query ? (ranges.length ? `${index + 1}/${ranges.length}` : "없음") : ""}</span>
      <Button variant="ghost" size="icon-xs" aria-label="이전 결과" tooltip="위로 (Enter)" disabled={!ranges.length} onClick={() => step(1)}><ChevronUp /></Button>
      <Button variant="ghost" size="icon-xs" aria-label="다음 결과" tooltip="아래로 (⇧Enter)" disabled={!ranges.length} onClick={() => step(-1)}><ChevronDown /></Button>
      <Button variant="ghost" size="icon-xs" aria-label="찾기 닫기" tooltip="닫기 (Esc)" onClick={onClose}><X /></Button>
    </div>
  );
}
