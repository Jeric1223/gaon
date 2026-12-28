import type { Goal } from "../../../shared/protocol";
import { GOAL_STATUS } from "./goalStatus";

/** 이 워크스페이스의 지난 목표와 비용 합계. */
export function GoalHistory({ goals }: { goals: Goal[] }) {
  if (!goals.length) return null;
  const total = goals.reduce((n, g) => n + g.costUsd, 0);
  return (
    <details className="goal-history">
      <summary>목표 {goals.length}개 · 비용 합계 ${total.toFixed(2)}{goals.some((g) => g.costUnknown) && " + 알 수 없는 비용"}</summary>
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
