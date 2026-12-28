import type { Goal } from "../../../shared/protocol";

export const GOAL_STATUS: Record<Goal["status"], string> = {
  scheduled: "예약됨",
  running: "작업 중",
  deciding: "판단 중",
  "waiting-user": "답 대기",
  paused: "일시정지",
  done: "완료",
  stopped: "중단됨",
  failed: "실패",
};
