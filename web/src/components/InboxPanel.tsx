import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { chatTitle } from "../chatGroups";
import { inboxItems, type InboxItem } from "../inbox";
import { chatKey, useStore } from "../store";
import { parseQuestions } from "../tools";
import { GoalAsk } from "./GoalAsk";
import { PermissionCard } from "./PermissionCard";
import { QuestionCard } from "./QuestionCard";

/** 오른쪽 패널 "답할 것". 채팅을 옮기지 않고 답한다. "모두 허용"은 두지 않는다. */
export function InboxPanel({ onClose }: { onClose: () => void }) {
  const state = useStore(useShallow((s) => ({ workspaces: s.workspaces, chats: s.chats, goals: s.goals, goalAsked: s.goalAsked })));
  const connected = useStore((s) => s.connected);
  const items = inboxItems(state);
  // 열 때 초점은 제목에 둔다. 허용 단추에 두면 치던 Enter가 승인이 된다.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);

  const go = (item: InboxItem) => {
    const s = useStore.getState();
    s.showChief(false);
    s.selectWorkspace(item.workspaceId);
    if (s.workspaces.find((w) => w.id === item.workspaceId)?.chats.includes(item.chatId)) s.selectChat(item.chatId);
  };
  const where = (item: InboxItem) => {
    const w = state.workspaces.find((x) => x.id === item.workspaceId)!;
    const project = w.chat ? "일반 채팅" : (w.dir.split("/").filter(Boolean).pop() ?? w.dir);
    return `${project} · ${chatTitle(state.chats[chatKey(item.workspaceId, item.chatId)])}`;
  };
  const card = (item: InboxItem) => {
    const { answerPermission, replyGoal } = useStore.getState();
    if (item.kind === "goal") {
      return (
        <div className="perm-card question-card" role="group" aria-label="목표의 질문">
          <p className="q-stage" title={item.goal.text}>목표: {item.goal.text}</p>
          <fieldset className="goal-ask" disabled={!connected}>
            <GoalAsk goal={item.goal} onReply={replyGoal} />
          </fieldset>
        </div>
      );
    }
    const p = item.permission;
    const questions = p.tool === "AskUserQuestion" ? parseQuestions(p.input) : null;
    return questions ? (
      <QuestionCard questions={questions} stage={p.stage} onAnswer={(a) => answerPermission(p.id, a !== null, a ?? undefined)} />
    ) : (
      <PermissionCard p={p} onAnswer={(allow) => answerPermission(p.id, allow)} />
    );
  };

  return (
    <aside
      className="git-panel inbox-panel"
      aria-label="답할 것"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) onClose();
      }}
    >
      <div className="git-head">
        <h2 ref={title} tabIndex={-1}>답할 것 {items.length}</h2>
        <Button variant="ghost" size="icon-xs" aria-label="답할 것 닫기" onClick={onClose}><X /></Button>
      </div>
      {!connected && <p className="inbox-note" role="status">연결이 끊겨 답할 수 없습니다</p>}
      {connected && items.length === 0 && <p className="inbox-note">답할 것이 없습니다</p>}
      <div className="inbox-list">
        {items.map((item) => (
          <section key={item.key} className="inbox-item">
            <button type="button" className="inbox-where" title="이 채팅으로 가기" onClick={() => go(item)}>{where(item)}</button>
            {card(item)}
          </section>
        ))}
      </div>
    </aside>
  );
}
