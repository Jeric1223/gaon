import { useEffect, useRef, useState } from "react";
import { Paperclip } from "lucide-react";
import { ChatMarkdown } from "../components/ChatMarkdown";
import { PermissionCard } from "../components/PermissionCard";
import { ChatTabs } from "../components/ChatTabs";
import { ContextRing, SessionControls } from "../components/SessionControls";
import { QuestionCard } from "../components/QuestionCard";
import { SlashMenu } from "../components/SlashMenu";
import { ToolChip } from "../components/ToolChip";
import { parseQuestions } from "../tools";
import { selectChat, useStore } from "../store";
import { usageView } from "../usage";
import { filterCommands, slashQuery } from "../slash";
import { composeMessage, readAttachment, type Attachment } from "../attach";
import type { CommandInfo } from "../../../shared/protocol";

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
  // / 메뉴: Claude 채팅에서 "/이름"만 쳤을 때 뜬다. Esc로 닫으면 글을 고칠 때까지 다시 뜨지 않는다.
  const [menuClosed, setMenuClosed] = useState(false);
  const [picked, setPicked] = useState(0);
  const query = s.harness === "claude" ? slashQuery(text) : null;
  const allCommands = s.activeWorkspace ? s.commands[s.activeWorkspace] : undefined;
  const menu = query !== null && !menuClosed && allCommands ? filterCommands(allCommands, query) : [];
  // 메뉴가 열릴 때마다 다시 받는다(그사이 만든 스킬도 보이게).
  useEffect(() => {
    if (query !== null) s.loadCommands();
  }, [query !== null, s.activeWorkspace]);
  const edit = (t: string) => {
    setText(t);
    setMenuClosed(false);
    setPicked(0);
  };
  const pick = (c: CommandInfo) => edit(`/${c.name} `);
  // Git 패널의 "채팅에 넣기": 쓰던 글 뒤에 붙이고 입력칸으로 옮긴다. 보내는 건 사용자가 한다.
  const textarea = useRef<HTMLTextAreaElement>(null);
  const fill = s.composerFill;
  useEffect(() => {
    if (!fill) return;
    setText((t) => (t.trim() ? `${t}\n\n${fill.text}` : fill.text));
    textarea.current?.focus();
    s.takeComposerFill();
  }, [fill?.n]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const attach = async (files: File[]) => {
    const read = await Promise.all(files.map(readAttachment));
    const ok: Attachment[] = [];
    const errors: string[] = [];
    for (const [i, r] of read.entries()) {
      if (typeof r === "string") errors.push(r);
      else if (r.kind === "image" && s.harness !== "claude") errors.push(`${files[i]!.name}: 이미지는 Claude 채팅에만 붙일 수 있습니다`);
      else ok.push(r);
    }
    setAttachments((a) => [...a, ...ok]);
    setAttachError(errors.length ? errors.join("\n") : null);
  };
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
    const m = composeMessage(text.trim(), attachments);
    if ((!m.text && !m.images.length) || !chatReady) return;
    if (streaming) queueChat(m.text, m.images);
    else sendChat(m.text, m.images);
    edit("");
    setAttachments([]);
    setAttachError(null);
  };
  return (
    <section
      className={dragging ? "chat dragging" : "chat"}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        if (chatReady) void attach([...e.dataTransfer.files]);
      }}
    >
      <ChatTabs />
      <div className="messages">
        {messages.map((m, i) =>
          m.role === "tool" ? (
            <ToolChip key={i} m={m} />
          ) : (
            <div key={i} className={`msg ${m.role}`}>
              {m.images && (
                <div className="msg-images">
                  {m.images.map((img, j) => (
                    <img key={j} src={`data:${img.mediaType};base64,${img.data}`} alt={`첨부 이미지 ${j + 1}`} />
                  ))}
                </div>
              )}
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
                <span>{q.images ? `[이미지 ${q.images.length}장] ` : ""}{q.text}</span>
                <button className="secondary" aria-label="대기열에서 빼기" onClick={() => unqueueChat(i)}>×</button>
              </li>
            ))}
          </ol>
        )}
        {attachments.length > 0 && (
          <ul className="attachments" aria-label="첨부">
            {attachments.map((a, i) => (
              <li key={i}>
                {a.kind === "image" && <img src={`data:${a.mediaType};base64,${a.data}`} alt="" />}
                <span>{a.name}</span>
                <button className="secondary" aria-label={`${a.name} 빼기`} onClick={() => setAttachments((l) => l.filter((_, j) => j !== i))}>×</button>
              </li>
            ))}
          </ul>
        )}
        {attachError && <p className="attach-error" role="alert">{attachError}</p>}
        {menu.length > 0 && <SlashMenu items={menu} selected={Math.min(picked, menu.length - 1)} onPick={pick} />}
        <textarea
          ref={textarea}
          value={text}
          placeholder={!chatReady ? "채팅을 여는 중…" : streaming ? "응답이 끝나면 보낼 메시지를 입력하세요" : "메시지를 입력하세요"}
          disabled={!chatReady}
          onChange={(e) => edit(e.target.value)}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            void attach([...e.clipboardData.files]);
          }}
          onKeyDown={(e) => {
            if (menu.length > 0 && !e.nativeEvent.isComposing) {
              const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
              if (step) {
                e.preventDefault();
                setPicked((p) => (Math.min(p, menu.length - 1) + step + menu.length) % menu.length);
                return;
              }
              if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                e.preventDefault();
                pick(menu[Math.min(picked, menu.length - 1)]!);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMenuClosed(true);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="composer-bar">
          <button className="attach-button" aria-label="파일 붙이기" title="파일 붙이기 (끌어다 놓기·붙여넣기도 됩니다)" disabled={!chatReady} onClick={() => fileInput.current?.click()}>
            <Paperclip className="size-3.5" />
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              void attach([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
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
