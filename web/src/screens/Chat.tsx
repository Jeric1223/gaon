import { useEffect, useRef, useState } from "react";
import { ChatMarkdown } from "../components/ChatMarkdown";
import { PermissionCard } from "../components/PermissionCard";
import { ChatTabs } from "../components/ChatTabs";
import { ContextRing, SessionControls } from "../components/SessionControls";
import { QuestionCard } from "../components/QuestionCard";
import { ToolChip } from "../components/ToolChip";
import { parseQuestions } from "../tools";
import { selectChat, useStore } from "../store";
import { usageView } from "../usage";

const NOTICE_TITLE = {
  "needs-login": "로그인이 필요합니다. 터미널에서 다음을 실행한 뒤 다시 시도하세요:",
  "not-installed": "하네스가 설치돼 있지 않습니다:",
  limit: "사용 한도에 도달했습니다:",
  refused: "안전 검사에서 채팅을 열지 않았습니다:",
  failed: "문제가 생겼습니다:",
} as const;

export function Chat() {
  const s = useStore();
  const { sendChat, queueChat, unqueueChat, interrupt, answerPermission, configureChat, refreshUsage, connected } = s;
  const { messages, streaming, pendingPermissions, ready: chatReady, options, settings, context, queue } = selectChat(s);
  const notice = selectChat(s).notice ?? s.notice;
  const [text, setText] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: "end" });
  }, [messages, pendingPermissions.length, notice]);
  // 접속하면 한 번, 이후에는 창으로 돌아왔을 때 5분 넘게 묵은 값만 다시 묻는다(턴이 끝날 때는 스토어가 묻는다).
  useEffect(() => {
    if (!connected) return;
    refreshUsage();
    const onFocus = () => {
      const at = useStore.getState().usage?.at ?? 0;
      if (Date.now() - at > 5 * 60_000) refreshUsage();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [connected, refreshUsage]);
  const usage = s.usage && usageView(s.usage.claude);
  const submit = () => {
    const t = text.trim();
    if (!t || !chatReady) return;
    if (streaming) queueChat(t);
    else sendChat(t);
    setText("");
  };
  return (
    <section className="chat">
      <ChatTabs />
      <div className="messages">
        {messages.map((m, i) =>
          m.role === "tool" ? (
            <ToolChip key={i} m={m} />
          ) : (
            <div key={i} className={`msg ${m.role}`}>
              {m.role === "assistant" ? <ChatMarkdown text={m.text} /> : m.text}
            </div>
          ),
        )}
        {pendingPermissions.map((p) => {
          const questions = p.tool === "AskUserQuestion" ? parseQuestions(p.input) : null;
          return questions ? (
            <QuestionCard key={p.id} questions={questions} onAnswer={(a) => answerPermission(p.id, a !== null, a ?? undefined)} />
          ) : (
            <PermissionCard key={p.id} p={p} onAnswer={(allow) => answerPermission(p.id, allow)} />
          );
        })}
        {notice && (
          <div className={`notice ${notice.kind}`}>
            <b>{NOTICE_TITLE[notice.kind]}</b>
            <pre>{notice.message}</pre>
          </div>
        )}
        <div ref={bottom} />
      </div>
      <div className="composer">
        {queue.length > 0 && (
          <ol className="queue" aria-label="대기 중인 메시지">
            {queue.map((q, i) => (
              <li key={i}>
                <span>{q}</span>
                <button className="secondary" aria-label="대기열에서 빼기" onClick={() => unqueueChat(i)}>×</button>
              </li>
            ))}
          </ol>
        )}
        <textarea
          value={text}
          placeholder={!chatReady ? "채팅을 여는 중…" : streaming ? "응답이 끝나면 보낼 메시지를 입력하세요" : "메시지를 입력하세요"}
          disabled={!chatReady}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="composer-bar">
          {options && <SessionControls options={options} settings={settings} onChange={configureChat} />}
          <span className="spacer" />
          {usage && <span className={`usage-chip ${usage.level}`} title={usage.title} aria-label={usage.title.replaceAll("\n", ", ")}>{usage.label}</span>}
          {context && <ContextRing tokens={context.tokens} window={context.window} />}
          {streaming ? <button onClick={interrupt}>중단</button> : <button onClick={submit} disabled={!chatReady}>보내기</button>}
        </div>
      </div>
    </section>
  );
}
