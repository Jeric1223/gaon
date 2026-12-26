import type { Goal } from "../../../shared/protocol";

/** 이 워크스페이스의 지난 목표와 비용 합계. */
export function GoalHistory({ goals }: { goals: Goal[] }) {
  if (!goals.length) return null;
  const total = goals.reduce((n, g) => n + g.costUsd, 0);
  return (
    <details>
      <summary className="goal-num">목표 {goals.length}개 · 비용 합계 ${total.toFixed(2)}{goals.some((g) => g.costUnknown) && " + 알 수 없는 비용"}</summary>
      <ol className="goal-log">
        {[...goals].reverse().slice(0, 20).map((g) => (
          <li key={g.id}>
            {new Date(g.createdAt).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" })} · ${g.costUsd.toFixed(2)}{g.costUnknown && " + 알 수 없음"} — {g.text}
          </li>
        ))}
      </ol>
    </details>
  );
}
