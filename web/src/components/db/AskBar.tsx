import { useEffect, useRef, type KeyboardEvent } from "react";
import { closeAsk, setAskText, useDbAi } from "../../db/ai";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

/** ⌘I로 여는 한 줄 입력칸과 답의 미리보기. 넣기(Tab)·버리기(Esc)는 사용자가 한다. */
export function AskBar({ tabId, selected, onSend, onInsert, onClose, focus }: { tabId: string; /** 편집기에 선택한 글이 있다. */ selected: boolean; onSend: () => void; onInsert: () => void; onClose: () => void; /** 바뀔 때마다 입력칸에 초점을 둔다. */ focus: number }) {
  const ask = useDbAi((s) => s.asks[tabId]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), [focus, !ask]);
  if (!ask) return null;
  const sql = ask.status === "done" ? ask.answer?.sql : undefined;
  const close = () => (closeAsk(tabId), onClose());
  const onKeyDown = (e: KeyboardEvent) => {
    // 한글을 조합하는 중의 키는 글자를 끝내는 것이다.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") return e.preventDefault(), e.stopPropagation(), close();
    if (e.key === "Tab" && !e.shiftKey && sql) return e.preventDefault(), onInsert();
    if (e.key === "Enter" && e.target === input.current) e.preventDefault(), onSend();
  };
  const sends = ask.fix ? "테이블·칸 이름과 함께 실패한 문장·오류도 보냅니다" : selected ? "테이블·칸 이름과 함께 선택한 SQL도 보냅니다" : "테이블·칸 이름을 함께 보냅니다. 결과 행은 보내지 않습니다";
  const preview = sql ?? ask.answer?.explain ?? ask.preview;
  return (
    <div className="db-ask" onKeyDown={onKeyDown}>
      <div className="db-ask-row">
        <Input ref={input} aria-label="AI에게 요청" className="h-7 flex-1 text-sm" maxLength={2000} value={ask.ask} onChange={(e) => setAskText(tabId, e.target.value)} placeholder={ask.fix ? "덧붙일 말 (선택)" : selected ? "선택한 SQL을 어떻게 할까요? (고치기·설명)" : "어떤 SQL이 필요한가요?"} />
        {ask.status !== "input" && <Button size="xs" variant="ghost" onClick={onSend}>다시 요청</Button>}
        <Button size="xs" variant="ghost" onClick={close}>닫기 <kbd>Esc</kbd></Button>
      </div>
      <p className="db-ask-note">{sends}</p>
      {(ask.status === "running" || preview) && ask.status !== "error" && <pre className="db-ask-preview" aria-label="AI의 답" aria-busy={ask.status === "running"}>{preview || "쓰는 중…"}</pre>}
      {ask.partial && <p className="db-ask-note">구조가 커서 일부만 보냈습니다</p>}
      {ask.message && <p className="db-ask-note db-error" role="alert">{ask.message}</p>}
      {sql && (
        <div className="db-ask-row">
          <Button size="xs" onClick={onInsert}>넣기 <kbd>Tab</kbd></Button>
          <Button size="xs" variant="ghost" onClick={close}>버리기 <kbd>Esc</kbd></Button>
        </div>
      )}
    </div>
  );
}
