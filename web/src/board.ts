// 작업 보드의 열 배치와 끌기: 프로젝트로 거르고, 할 일은 적은 순서로, 나머지는 최근 바뀐 것부터, "끝"은 20개까지.
import type { BoardCard, BoardColumn } from "../../shared/protocol";

export const COLUMNS: [BoardColumn, string][] = [["todo", "할 일"], ["scheduled", "예약"], ["running", "진행 중"], ["waiting", "답 대기"], ["review", "검토"], ["done", "끝"]];
export const DONE_LIMIT = 20;

export function arrange(cards: BoardCard[], project: string): Record<BoardColumn, BoardCard[]> {
  const out: Record<BoardColumn, BoardCard[]> = { todo: [], scheduled: [], running: [], waiting: [], review: [], done: [] };
  // 할 일은 updatedAt으로 섞지 않고 받은 순서(사용자가 정한 우선순위)를 지킨다.
  const sorted = [...cards.filter((c) => c.todo), ...cards.filter((c) => !c.todo).sort((a, b) => b.updatedAt - a.updatedAt)];
  for (const c of sorted) if (!project || c.workspaceId === project) out[c.column].push(c);
  out.done = out.done.slice(0, DONE_LIMIT);
  return out;
}

export type BoardAction = "start" | "resume" | "pause" | "stop";
export const ACTION_LABEL: Record<BoardAction, string> = { start: "시작", resume: "재개", pause: "일시정지", stop: "중단" };

/** 끌거나 메뉴로 옮길 수 있는 카드. 채팅·하위 목표 없는 분업은 보기만 한다. */
export const movable = (c: BoardCard) => !!c.todo || !!c.goalId;

/**
 * 카드를 그 열에 놓으면 하는 일. 열은 실제 상태라서 카드만 옮기지 않고 동작을 한다.
 * 못 하면 이유를 돌려주고, 제자리면 null.
 */
export function dropAction(c: BoardCard, to: BoardColumn): { action: BoardAction } | { no: string } | null {
  if (c.column === to) return null;
  if (c.missing) return { no: "폴더가 없습니다" };
  if (c.todo) return to === "running" ? { action: "start" } : { no: "할 일은 '진행 중'에 놓아 시작합니다" };
  if (c.column === "review" || to === "review") return { no: "검토와 합치기는 비교 창에서 합니다" };
  const s = c.status;
  if (to === "running") {
    if (s === "paused") return { action: "resume" };
    if (s === "waiting-user") return { no: "질문에 답해야 넘어갑니다" };
    // 실패·중단한 목표는 같은 글로 새 목표를 시작한다.
    if (c.text && (s === "failed" || s === "stopped")) return { action: "start" };
  }
  if (to === "waiting" && (s === "running" || s === "deciding")) return { action: "pause" };
  if (to === "done" && c.column !== "done") return { action: "stop" };
  return { no: "이 열로는 옮길 수 없습니다" };
}

/** 할 일 id를 target 자리에 놓을 때 그 앞에 둘 id(없으면 맨 뒤). 아래로 끌면 target 뒤로 간다. */
export function beforeOf(todos: BoardCard[], id: string, target: string): string | undefined {
  const from = todos.findIndex((c) => c.id === id);
  const to = todos.findIndex((c) => c.id === target);
  return from >= 0 && from < to ? todos[to + 1]?.id : target;
}
