import { Button } from "@/components/ui/button";
import type { Goal } from "../../../shared/protocol";
import { GOAL_STATUS } from "./goalStatus";
import { goalFinished, shownSquad, squadFinished, useDismissed } from "../dismissed";
import { latestSquad } from "../squad";
import { chatKey, useStore } from "../store";

/** 이 워크스페이스의 지난 목표와 비용 합계. 닫은 목표·분업 띠는 여기서 다시 연다. */
export function GoalHistory({ workspaceId, goals }: { workspaceId: string; goals: Goal[] }) {
  const dismissed = useDismissed();
  const squads = useStore((s) => s.squads[workspaceId]);
  const current = useStore((s) => s.goals);
  const open = useStore((s) => s.workspaces.find((w) => w.id === workspaceId)?.chats);
  const latest = latestSquad(squads);
  const shown = shownSquad(squads, dismissed.opened[workspaceId], dismissed.squads);
  const closedSquads = [...(squads ?? [])].reverse().filter((q) => q.id in dismissed.squads && squadFinished(q) && q.id !== shown?.id);
  // 목표 띠는 채팅마다 마지막 목표만 보인다. 채팅이 열려 있는 것만 다시 열 수 있다.
  const closedGoals = [...goals].reverse().filter((g) => g.id in dismissed.goals && goalFinished(g) && current[chatKey(workspaceId, g.chatId)]?.id === g.id && open?.includes(g.chatId));
  const closed = closedSquads.length + closedGoals.length;
  if (!goals.length && !closed) return null;
  const total = goals.reduce((n, g) => n + g.costUsd, 0);
  const row = (id: string, kind: string, text: string, disabled: boolean, reopen: () => void) => (
    <li key={id} className="flex items-center gap-2">
      <span className="min-w-0 flex-1 truncate" title={text}>닫은 {kind} — {text}</span>
      <Button variant="outline" size="xs" disabled={disabled} title={disabled ? "새 분업이 도는 중에는 열 수 없습니다" : undefined} aria-label={`${text} 다시 열기`} onClick={reopen}>다시 열기</Button>
    </li>
  );
  return (
    <details className="goal-history">
      <summary>
        목표 {goals.length}개 · 비용 합계 ${total.toFixed(2)}{goals.some((g) => g.costUnknown) && " + 알 수 없는 비용"}{closed > 0 && ` · 닫은 띠 ${closed}개`}
      </summary>
      {closed > 0 && (
        <ul className="closed-bars m-0 mt-1.5 flex list-none flex-col gap-1 p-0">
          {closedSquads.map((q) => row(q.id, "분업", q.text, !!latest && !squadFinished(latest), () => dismissed.reopenSquad(q, latest!.id)))}
          {closedGoals.map((g) =>
            row(g.id, "목표", g.text, false, () => {
              dismissed.reopenGoal(g.id);
              useStore.getState().revealChat(workspaceId, g.chatId);
            }),
          )}
        </ul>
      )}
      <ol>
        {[...goals].reverse().slice(0, 20).map((g) => (
          <li key={g.id}>
            <time>{new Date(g.createdAt).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" })}</time>
            <span className={`goal-badge ${g.status}`}>{GOAL_STATUS[g.status]}</span>
            <span className="goal-history-text" title={g.text}>{g.text}</span>
            <span className="goal-history-cost">${g.costUsd.toFixed(2)}{g.costUnknown && " + 알 수 없음"}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
