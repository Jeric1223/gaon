// 작업 모드: 이름을 붙인 모델·추론 강도 묶음. 권한 모드는 담지 않는다. 에이전트별로 이 컴퓨터에 저장한다.
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ChatSettings, ModelOption } from "../../shared/protocol";

export interface WorkMode {
  name: string;
  model: string;
  /** 없으면 모델의 기본 강도. */
  effort?: string;
}

export const MAX_MODES = 10;
export const MAX_MODE_NAME = 40;

const INITIAL: Record<string, WorkMode[]> = {
  claude: [
    { name: "설계", model: "opus", effort: "high" },
    { name: "구현", model: "sonnet", effort: "medium" },
    { name: "빠른 수정", model: "sonnet", effort: "low" },
    { name: "검증", model: "sonnet", effort: "high" },
  ],
};
const NONE: WorkMode[] = [];

interface WorkModes {
  /** 한 번이라도 고친 에이전트만 있다. 모두 지운 것([])도 고친 것이라 처음 값을 되살리지 않는다. */
  byHarness: Record<string, WorkMode[]>;
  setModes(harness: string, modes: WorkMode[]): void;
}

// 테스트(bun)에는 localStorage가 없다. 없으면 저장하지 않는다.
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

export const useWorkModes = create<WorkModes>()(
  persist(
    (set) => ({
      byHarness: {},
      setModes: (harness, modes) => set((s) => ({ byHarness: { ...s.byHarness, [harness]: modes } })),
    }),
    {
      name: "gaon.workModes",
      storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)),
      partialize: (s) => ({ byHarness: s.byHarness }),
    },
  ),
);

export const modesOf = (byHarness: Record<string, WorkMode[]>, harness: string): WorkMode[] => byHarness[harness] ?? INITIAL[harness] ?? NONE;

/** 저장하지 못하는 이유. others는 고치는 것을 뺀 같은 에이전트의 모드. */
export function modeError(others: WorkMode[], draft: WorkMode): string | null {
  const name = draft.name.trim();
  if (!name || [...name].length > MAX_MODE_NAME) return `이름은 1~${MAX_MODE_NAME}자로 적어 주세요`;
  if (others.some((m) => m.name === name)) return "같은 이름의 작업 모드가 있습니다";
  if (!draft.model) return "모델을 골라 주세요";
  if (others.length >= MAX_MODES) return `작업 모드는 ${MAX_MODES}개까지 만들 수 있습니다`;
  return null;
}

/** 이 모드를 고를 수 없는 이유. 다른 모델·강도로 바꿔 고르지 않는다. */
export function modeBlock(mode: WorkMode, models: ModelOption[]): string | null {
  const model = models.find((m) => m.id === mode.model);
  if (!model) return `모델 목록에 ${mode.model} 없음`;
  if (mode.effort && !model.efforts.includes(mode.effort)) return `${model.label}이(가) 강도 ${mode.effort}를 지원하지 않음`;
  return null;
}

/** 지금 모델·강도와 같은 모드. 없으면 화면은 "직접 설정"을 보인다. */
export const currentMode = (modes: WorkMode[], modelId: string, effort: string | undefined): WorkMode | undefined =>
  modes.find((m) => m.model === modelId && m.effort === effort);

/** 모델과 강도만 바꾼다. */
export const applyMode = (settings: ChatSettings, mode: WorkMode): ChatSettings => ({ ...settings, model: mode.model, effort: mode.effort });
