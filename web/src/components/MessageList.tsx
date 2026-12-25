import { memo } from "react";
import type { ChatMessage } from "../store";
import { ChatMarkdown } from "./ChatMarkdown";
import { RewindButton } from "./Rewind";
import { ToolChip } from "./ToolChip";

/** 스토어는 바뀐 메시지만 새 객체로 만든다. 그래서 memo만으로 지난 메시지는 다시 그리지(마크다운을 다시 읽지) 않는다. */
const Message = memo(function Message({ m }: { m: ChatMessage }) {
  if (m.role === "tool") return <ToolChip m={m} />;
  return (
    <div className={`msg ${m.role}`}>
      {m.images && (
        <div className="msg-images">
          {m.images.map((img, j) => (
            <img key={j} src={`data:${img.mediaType};base64,${img.data}`} alt={`첨부 이미지 ${j + 1}`} />
          ))}
        </div>
      )}
      {m.role === "assistant" ? <ChatMarkdown text={m.text} /> : m.text}
      {m.role === "user" && <RewindButton uuid={m.uuid} />}
      {m.at && (
        <time className="msg-time" dateTime={new Date(m.at).toISOString()} title={new Date(m.at).toLocaleString("ko-KR")}>
          {new Date(m.at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}
        </time>
      )}
    </div>
  );
});

/** 입력창에 글을 칠 때마다 Chat이 다시 그려진다. messages가 그대로면 목록 전체를 건너뛴다. */
export const MessageList = memo(function MessageList({ messages }: { messages: ChatMessage[] }) {
  return messages.map((m, i) => <Message key={i} m={m} />);
});
