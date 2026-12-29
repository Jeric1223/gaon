import { expect, test } from "bun:test";
import type { Goal, ModelOption, RelayRun } from "../../shared/protocol";
import { DEFAULT_STAGES, stagesOf } from "./components/RelayStageEditor";
import { stageCards } from "./relayView";

const run = (stage: number, status: RelayRun["status"], extra: Partial<RelayRun> = {}): RelayRun => ({ stage, round: 1, status, steps: 1, costUsd: 0.5, ...extra });
const goal = (status: Goal["status"], runs: RelayRun[], extra: Partial<Goal> = {}) =>
  ({ status, ...extra, relay: { stages: ["계획", "구현", "검증"].map((name) => ({ name, model: "sonnet" })), permissionMode: "default", current: 0, backs: 0, runs } }) as Goal;
const states = (g: Goal) => stageCards(g).map((c) => c.state);

test("목표 상태와 회차로 카드 상태를 정한다", () => {
  const running = [run(0, "done"), run(1, "running")];
  expect(states(goal("running", running))).toEqual(["done", "running", "waiting"]);
  expect(states(goal("waiting-user", running))).toEqual(["done", "asking", "waiting"]);
  expect(states(goal("paused", running))).toEqual(["done", "waiting", "waiting"]);
  expect(states(goal("stopped", running))).toEqual(["done", "failed", "waiting"]);
  expect(stageCards(goal("paused", running, { pauseReason: "지시 상한" }))[1]!.line).toBe("지시 상한");
});

test("되돌아간 단계는 회차와 지시·비용을 모으고, 문제를 찾은 단계는 실패다", () => {
  const cards = stageCards(goal("running", [run(0, "done"), run(1, "done"), run(2, "failed"), run(1, "running", { round: 2 })]));
  expect(cards.map((c) => c.state)).toEqual(["done", "running", "failed"]);
  expect(cards[1]!.runs.map((r) => r.index)).toEqual([1, 3]);
  expect([cards[1]!.steps, cards[1]!.costUsd]).toEqual([2, 1]);
});

test("단계는 고른 작업 모드의 지금 값을 복사하고, 이름이 비었거나 못 고르는 모드면 시작할 수 없다", () => {
  const modes = [{ name: "설계", model: "opus", effort: "high" }, { name: "구현", model: "sonnet" }, { name: "검증", model: "sonnet" }, { name: "옛것", model: "old" }];
  const models: ModelOption[] = [{ id: "opus", label: "Opus", efforts: ["high"] }, { id: "sonnet", label: "Sonnet", efforts: [] }];
  expect(stagesOf(DEFAULT_STAGES, modes, models)).toEqual([{ name: "계획", model: "opus", effort: "high" }, { name: "구현", model: "sonnet" }, { name: "검증", model: "sonnet" }]);
  const [a, b] = DEFAULT_STAGES as [(typeof DEFAULT_STAGES)[0], (typeof DEFAULT_STAGES)[0]];
  for (const rows of [[a], [a, b, a, b, a, b], [a, { ...b, name: " " }], [a, { ...b, mode: "옛것" }], [a, { ...b, mode: "없음" }]]) expect(stagesOf(rows, modes, models)).toBeNull();
});
