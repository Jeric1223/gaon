// 이어달리기 단계 지도에 보일 값. 저장된 회차(runs)를 단계별 카드로 묶는다.
import type { Goal, RelayRun, RelayStage } from "../../shared/protocol";

export type StageState = "waiting" | "running" | "asking" | "done" | "failed";
export const STAGE_STATE_LABEL: Record<StageState, string> = { waiting: "대기", running: "진행 중", asking: "답 대기", done: "완료", failed: "실패" };

export interface StageCard {
  stage: RelayStage;
  state: StageState;
  line?: string;
  steps: number;
  costUsd: number;
  /** 이 단계의 회차들(runs의 위치). */
  runs: { index: number; run: RelayRun }[];
}

export function stageCards(goal: Goal): StageCard[] {
  const relay = goal.relay!;
  return relay.stages.map((stage, i) => {
    const runs = relay.runs.flatMap((run, index) => (run.stage === i ? [{ index, run }] : []));
    const last = runs.at(-1)?.run;
    let state: StageState = !last ? "waiting" : last.status === "failed" ? "failed" : "done";
    let line = last?.line;
    if (last?.status === "running") {
      const { status } = goal;
      state = status === "done" ? "done" : status === "stopped" || status === "failed" ? "failed" : status === "waiting-user" ? "asking" : status === "running" || status === "deciding" ? "running" : "waiting";
      if (status === "paused") line = goal.pauseReason;
      if (status === "waiting-user") line = goal.question ?? "권한 요청에 답을 기다립니다";
    }
    return { stage, state, ...(line ? { line } : {}), steps: runs.reduce((n, r) => n + r.run.steps, 0), costUsd: runs.reduce((n, r) => n + r.run.costUsd, 0), runs };
  });
}
