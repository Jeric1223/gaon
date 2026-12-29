// 이어달리기 목표: 단계마다 새 세션이 바통을 이어받는다. 여기는 저장 모양을 다루는 순수 함수만 둔다.
import type { Goal, PermissionMode, RelayRun, RelayStage, RelayState } from "../../shared/protocol";

export const MIN_STAGES = 2;
export const MAX_STAGES = 5;
export const MAX_STAGE_NAME = 40;
export const MAX_BATON = 4000;
export const MAX_BACKS = 3;
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

/** 밖에서 온 단계 목록을 검증해 저장할 값만 남긴다. 틀리면 이유를 던진다. */
export function checkStages(input: unknown): RelayStage[] {
  if (!Array.isArray(input) || input.length < MIN_STAGES || input.length > MAX_STAGES) throw new Error(`이어달리기 단계는 ${MIN_STAGES}~${MAX_STAGES}개여야 합니다`);
  return input.map((raw, i) => {
    const { name, model, effort } = (raw ?? {}) as Record<string, unknown>;
    const at = `${i + 1}번째 단계`;
    const title = typeof name === "string" ? name.trim() : "";
    if (!title || [...title].length > MAX_STAGE_NAME) throw new Error(`${at}의 이름은 1~${MAX_STAGE_NAME}자로 적어 주세요`);
    if (typeof model !== "string" || !model || model.length > 100) throw new Error(`${at}의 모델이 올바르지 않습니다`);
    if (effort !== undefined && (typeof effort !== "string" || !EFFORTS.has(effort))) throw new Error(`${at}의 추론 강도가 올바르지 않습니다`);
    return { name: title, model, ...(effort !== undefined ? { effort: effort as string } : {}) };
  });
}

const newRun = (stage: number, round: number, baton?: string): RelayRun => ({ stage, round, status: "running", steps: 0, costUsd: 0, ...(baton ? { baton } : {}) });

export const startRelay = (stages: RelayStage[], permissionMode: PermissionMode): RelayState => ({ stages, permissionMode, current: 0, backs: 0, runs: [newRun(0, 1)] });

export const currentRun = (relay: RelayState): RelayRun => relay.runs.at(-1)!;
export const isLastStage = (relay: RelayState) => relay.current === relay.stages.length - 1;

/** 지금 회차를 status로 닫고 to 단계의 새 회차를 연다. */
export function advance(relay: RelayState, to: number, baton: string, status: "done" | "failed"): void {
  currentRun(relay).status = status;
  relay.current = to;
  relay.runs.push(newRun(to, relay.runs.filter((r) => r.stage === to).length + 1, baton));
}

/** 새 세션의 첫 지시. 앞 단계의 대화는 넣지 않고 바통만 넘긴다. */
export function stageBrief(goal: Goal): string {
  const relay = goal.relay!;
  const run = currentRun(relay);
  const names = relay.stages.map((s, i) => `${i + 1}. ${s.name}${i === relay.current ? " (지금)" : ""}`).join(", ");
  return [
    "이 목표는 여러 단계를 새 대화가 이어받아 진행합니다. 앞 단계의 대화는 볼 수 없으니 아래 글과 작업 폴더를 보고 이어 가세요.",
    `\n## 목표\n${goal.text}`,
    goal.added?.length ? `\n## 덧붙인 목표(위 목표와 함께 모두 이뤄야 합니다)\n${goal.added.map((a) => `- ${a}`).join("\n")}` : "",
    goal.workDir ? `\n## 작업하는 폴더\n${goal.workDir} (git worktree). 파일 수정과 검사는 이 폴더에서 합니다.` : "",
    run.baton ? `\n## 앞 단계가 넘긴 바통\n${run.baton}` : "",
    `\n## 이번에 할 일\n단계 구성: ${names}\n지금은 "${relay.stages[relay.current]!.name}" 단계${run.round > 1 ? `(${run.round}회차)` : ""}입니다. 이 단계의 일만 하고, 끝나면 무엇을 했고 무엇이 남았는지 알려 주세요. 다른 git worktree에서 고쳤으면 그 절대 경로도 알려 주세요.`,
  ]
    .filter(Boolean)
    .join("\n");
}
