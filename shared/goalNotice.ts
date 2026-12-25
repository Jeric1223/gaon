import type { Goal, GoalStatus } from "./protocol";

/** 사용자가 직접 한 일로 목표가 멈춘 이유. 이미 알고 있으므로 데스크톱에서 알리지 않는다. */
export const USER_PAUSE = {
  pause: "일시정지",
  intervene: "사용자 개입",
  interrupt: "사용자 중단",
  squad: "분업 일시정지",
  reopen: "채팅을 다시 열었거나 닫았습니다",
} as const;
/** 앱·연결이 끝나며 멈춘 이유. 그때는 알릴 창이 없다. */
export const EXIT_PAUSE = { restart: "앱 재시작", disconnect: "연결 끊김" } as const;
const QUIET = new Set<string>([...Object.values(USER_PAUSE), ...Object.values(EXIT_PAUSE)]);

/** 사용자에게 알릴 목표 상태의 제목(폰 푸시와 데스크톱이 같이 쓴다). */
export const GOAL_TITLE: Partial<Record<GoalStatus, string>> = { "waiting-user": "목표 확인 필요", done: "목표 완료", paused: "목표 일시정지", failed: "목표 실패" };

/** 도는 중인 목표. 이 채팅의 턴은 하나하나 알리지 않고 목표 상태만 알린다. */
export const goalMoving = (g: Pick<Goal, "status"> | undefined): boolean => g?.status === "running" || g?.status === "deciding" || g?.status === "waiting-user";

/** 알림을 한 번만 띄우려고 비교하는 상태. 권한 대기(질문 없음)는 permission.request 알림이 따로 간다. */
export const goalPhase = (g: Pick<Goal, "status" | "question">): GoalStatus | "permission" => (g.status === "waiting-user" && !g.question ? "permission" : g.status);

/** 사람이 답하거나 재개해야 이어지는 목표. 사용자가 직접 멈춘 것은 뺀다. */
export const goalNeedsUser = (g: Goal | undefined): boolean => !!g && (goalPhase(g) === "waiting-user" || (g.status === "paused" && !QUIET.has(g.pauseReason ?? "")));

/** 이 변화로 데스크톱 알림을 띄울 제목. 상태가 그대로이거나 알릴 것이 아니면 undefined. */
export function goalAlert(before: Goal | undefined, g: Goal): string | undefined {
  const phase = goalPhase(g);
  if (phase === "permission" || (before && goalPhase(before) === phase)) return undefined;
  if (g.status === "paused" && !goalNeedsUser(g)) return undefined;
  return GOAL_TITLE[g.status];
}
