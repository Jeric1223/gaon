import { useEffect, useRef, useState } from "react";
import { CHIEF_TEXT_MAX, type ChiefControl } from "../../../shared/protocol";
import { Button } from "@/components/ui/button";
import { ChiefDraftCard, CompareButton } from "../components/ChiefDraftCard";
import { ChiefCompareDialog } from "../components/SquadCompareDialog";
import { ChatMarkdown } from "../components/ChatMarkdown";
import { AppIcon } from "../components/AppIcon";
import { windowFocused } from "../notify";
import { useStore } from "../store";

const ACTION = { pause: "일시정지", resume: "재개", stop: "중단" } as const;
/** 빈 대화에서 누르면 입력창에 채운다(바로 보내지는 않는다). */
const SUGGESTIONS = ["지금 뭐 돌고 있어?", "멈춘 목표 있어?", "오늘 끝난 일 알려 줘"];

/** 비서가 고른 일시정지·재개·중단. 눌러야 실행된다. */
function ControlCard({ card, disabled, onSend }: { card: ChiefControl; disabled: boolean; onSend(id: string): void }) {
  return (
    <div className="chief-draft" role="group" aria-label="목표 제어">
      <b>{card.target}을(를) {ACTION[card.action]}할까요?</b>
      {card.error && <p className="attach-error" role="alert">{card.error}</p>}
      {card.status === "done" ? (
        <p className="chief-tool">실행했습니다.</p>
      ) : card.open ? (
        <div className="chief-draft-row"><Button size="sm" disabled={disabled} onClick={() => onSend(card.id)}>{ACTION[card.action]}</Button></div>
      ) : (
        <p className="chief-tool">지금은 할 수 없습니다.</p>
      )}
    </div>
  );
}

/** 총괄 비서와의 대화. 어느 프로젝트를 보고 있든 같은 대화다. */
export function Chief() {
  const { chief, chiefDraft, connected, sendChief, stopChief, setChiefDraft, sendReply, sendControl, openGoalChat, chiefShow, readChief } = useStore();
  // 이 화면을 연 뒤에 온 오류만 보인다.
  const notice = useStore((s) => s.notice);
  const before = useRef(notice);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  /** 비교 창을 연 목표. */
  const [comparing, setComparing] = useState<string>();
  const compared = comparing ? chief?.compares?.[comparing] : undefined;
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

  useEffect(() => {
    chiefShow(true);
    return () => chiefShow(false);
  }, []);
  // 창을 떠나 있는 동안 온 소식은 돌아왔을 때 읽은 것으로 친다.
  const unread = chief?.unread ?? 0;
  useEffect(() => {
    const read = () => {
      if (windowFocused()) readChief();
    };
    read();
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, [unread, connected]);

  const send = () => {
    if (canSend) sendChief(chiefDraft);
  };

  return (
    <section className="chief" aria-label="비서">
      <header className="chief-head">
        <AppIcon size={36} />
        <div>
          <b>비서</b>
          <small>모든 프로젝트를 읽어서 답합니다. 파일을 고치지 않고, 목표는 카드의 "시작"을 눌러야 돕니다.</small>
        </div>
      </header>
      <div className="chief-log" aria-live="polite">
        {items.length === 0 && !busy && (
          <div className="chief-empty">
            <AppIcon size={72} />
            <p className="title">무엇을 도와드릴까요?</p>
            <p>여러 프로젝트의 상태를 묻거나, 목표를 맡겨 보세요.</p>
            <div className="chief-suggest">
              {SUGGESTIONS.map((text) => (
                <button key={text} type="button" onClick={() => (setChiefDraft(text), input.current?.focus())}>{text}</button>
              ))}
            </div>
          </div>
        )}
        {items.map((item, i) =>
          item.type === "draft" ? (
            chief?.drafts[item.draftId ?? ""] && <ChiefDraftCard key={item.draftId} draft={chief.drafts[item.draftId!]!} projects={chief.projects} compare={chief.compares?.[chief.drafts[item.draftId!]!.goalId ?? ""]} onCompare={setComparing} />
          ) : item.type === "report" ? (
            <div key={i} className="chief-report">
              <p>{item.text}</p>
              {chief?.reports[item.report!] && (
                <div className="chief-draft-row">
                  <Button size="sm" variant="outline" disabled={!connected} onClick={() => openGoalChat(chief.reports[item.report!]!.goalId)}>채팅 열기</Button>
                  {chief.reports[item.report!]!.open && (
                    <Button size="sm" variant="outline" onClick={() => (setChiefDraft(`#${item.report} `), input.current?.focus())}>답하기</Button>
                  )}
                  <CompareButton compare={chief.compares?.[chief.reports[item.report!]!.goalId]} disabled={!connected} onClick={() => setComparing(chief.reports[item.report!]!.goalId)} />
                </div>
              )}
            </div>
          ) : item.type === "reply" ? (
            chief?.replies[item.replyId!] && (
              <div key={item.replyId} className="chief-draft" role="group" aria-label="답 전달">
                <b>{chief.replies[item.replyId!]!.target}에 이 말을 보낼까요?</b>
                <p className="chief-draft-text">{chief.replies[item.replyId!]!.text}</p>
                {chief.replies[item.replyId!]!.status === "sent" ? (
                  <p className="chief-tool">보냈습니다.</p>
                ) : chief.replies[item.replyId!]!.open ? (
                  <div className="chief-draft-row"><Button size="sm" disabled={!connected} onClick={() => sendReply(item.replyId!)}>보내기</Button></div>
                ) : (
                  <p className="chief-tool">지난 질문이라 보낼 수 없습니다.</p>
                )}
              </div>
            )
          ) : item.type === "control" ? (
            chief?.controls[item.controlId!] && <ControlCard key={item.controlId} card={chief.controls[item.controlId!]!} disabled={!connected} onSend={sendControl} />
          ) : item.type === "assistant" ? (
            <div key={i} className="chief-answer">
              <AppIcon size={32} />
              <div className="chief-bubble"><ChatMarkdown text={item.text} /></div>
            </div>
          ) : (
            <p key={i} className={`chief-${item.type}`}>{item.text}</p>
          ),
        )}
        {busy && <p className="chief-tool chief-typing">답하는 중…</p>}
        <div ref={end} />
      </div>
      {comparing && compared && <ChiefCompareDialog key={comparing} goalId={comparing} {...compared} onClose={() => setComparing(undefined)} />}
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
