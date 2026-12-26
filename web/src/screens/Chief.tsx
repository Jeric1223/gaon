import { useEffect, useRef } from "react";
import { Briefcase } from "lucide-react";
import { CHIEF_TEXT_MAX } from "../../../shared/protocol";
import { Button } from "@/components/ui/button";
import { ChiefDraftCard } from "../components/ChiefDraftCard";
import { ChatMarkdown } from "../components/ChatMarkdown";
import { useStore } from "../store";

/** 총괄 비서와의 대화. 어느 프로젝트를 보고 있든 같은 대화다. */
export function Chief() {
  const { chief, chiefDraft, connected, sendChief, stopChief, setChiefDraft } = useStore();
  // 이 화면을 연 뒤에 온 오류만 보인다.
  const notice = useStore((s) => s.notice);
  const before = useRef(notice);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const items = chief?.items ?? [];
  const busy = !!chief?.busy;
  const canSend = connected && !!chief && !busy && !!chiefDraft.trim();

  // 본문을 중괄호로 둔다: 새 Chrome의 scrollIntoView는 Promise를 돌려주고, React는 그것을 cleanup으로 부르려다 죽는다.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [items.length, busy]);
  useEffect(() => {
    input.current?.focus();
  }, []);

  const send = () => {
    if (canSend) sendChief(chiefDraft);
  };

  return (
    <section className="chief" aria-label="비서">
      <header className="chief-head">
        <Briefcase size={14} aria-hidden />
        <b>비서</b>
        <small>모든 프로젝트를 읽어서 답합니다. 파일을 고치지 않고, 목표는 카드의 "시작"을 눌러야 돕니다.</small>
      </header>
      <div className="chief-log" aria-live="polite">
        {items.length === 0 && !busy && <p className="chief-empty">“지금 뭐 돌고 있어?”처럼 물어보세요.</p>}
        {items.map((item, i) =>
          item.type === "draft" ? (
            chief?.drafts[item.draftId ?? ""] && <ChiefDraftCard key={item.draftId} draft={chief.drafts[item.draftId!]!} projects={chief.projects} />
          ) : item.type === "assistant" ? (
            <div key={i} className="chief-answer"><ChatMarkdown text={item.text} /></div>
          ) : (
            <p key={i} className={`chief-${item.type}`}>{item.text}</p>
          ),
        )}
        {busy && <p className="chief-tool">답하는 중…</p>}
        <div ref={end} />
      </div>
      {notice && notice !== before.current && <p className="attach-error" role="alert">{notice.message}</p>}
      <div className="chief-input">
        <textarea
          ref={input}
          aria-label="비서에게 보낼 글"
          value={chiefDraft}
          maxLength={CHIEF_TEXT_MAX}
          rows={2}
          placeholder={busy ? "답이 끝나면 보낼 수 있습니다" : "비서에게 물어보세요"}
          onChange={(e) => setChiefDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
        {busy ? (
          <Button size="sm" variant="outline" onClick={stopChief}>중단</Button>
        ) : (
          <Button size="sm" disabled={!canSend} onClick={send}>보내기</Button>
        )}
      </div>
    </section>
  );
}
