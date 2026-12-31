// 작업 보드의 열 배치: 프로젝트로 거르고, 최근 바뀐 것부터, "끝"은 20개까지.
import type { BoardCard, BoardColumn } from "../../shared/protocol";

export const COLUMNS: [BoardColumn, string][] = [["scheduled", "예약"], ["running", "진행 중"], ["waiting", "답 대기"], ["review", "검토"], ["done", "끝"]];
export const DONE_LIMIT = 20;

export function arrange(cards: BoardCard[], project: string): Record<BoardColumn, BoardCard[]> {
  const out: Record<BoardColumn, BoardCard[]> = { scheduled: [], running: [], waiting: [], review: [], done: [] };
  for (const c of [...cards].sort((a, b) => b.updatedAt - a.updatedAt)) if (!project || c.workspaceId === project) out[c.column].push(c);
  out.done = out.done.slice(0, DONE_LIMIT);
  return out;
}
