import { memo, useState, type RefObject } from "react";
import { railLabels } from "../chatRail";
import type { ChatMessage } from "../store";
import { Tip } from "./Tip";

/**
 * 대화 오른쪽의 "내가 보낸 말" 눈금. 누르면 그 메시지로 옮긴다. ↑↓로 고르고 Enter로 누른다.
 * 입력창에 글을 칠 때마다 다시 그리지 않게 memo로 둔다.
 */
export const ChatRail = memo(function ChatRail({ list, messages, onMove }: {
  list: RefObject<HTMLDivElement | null>;
  messages: ChatMessage[];
  /** 옮기기 직전. 새 글을 따라 내려가지 않게 한다. */
  onMove: () => void;
}) {
  const labels = railLabels(messages);
  /** Tab이 들어가는 눈금. 없으면 가장 최근 것. */
  const [active, setActive] = useState<number | null>(null);
  if (labels.length < 2) return null;
  const tabbed = Math.min(active ?? labels.length - 1, labels.length - 1);
  const jump = (i: number) => {
    const el = list.current;
    const msg = el?.querySelectorAll(":scope > .msg.user")[i];
    if (!el || !msg) return;
    onMove();
    const box = el.getBoundingClientRect();
    // 확대한 채팅은 화면 좌표와 스크롤 좌표의 배율이 다르다. 8px는 메시지 위에 남기는 틈.
    el.scrollTop += (msg.getBoundingClientRect().top - box.top) / (box.height / el.offsetHeight || 1) - 8;
  };
  return (
    <nav
      className="chat-rail"
      aria-label="내가 보낸 말"
      onKeyDown={(e) => {
        const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const next = Math.max(0, Math.min(labels.length - 1, tabbed + step));
        e.currentTarget.querySelectorAll("button")[next]!.focus();
      }}
    >
      {labels.map((label, i) => (
        <Tip key={i} label={label}>
          <button type="button" aria-label={`보낸 말 ${i + 1}: ${label}`} tabIndex={i === tabbed ? 0 : -1} onFocus={() => setActive(i)} onClick={() => jump(i)} />
        </Tip>
      ))}
    </nav>
  );
});
