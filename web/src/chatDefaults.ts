import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ChatSettings } from "../../shared/protocol";

/** 새 채팅·새 Claude 터미널이 시작할 때 쓰는 설정. 모델 목록이 하네스마다 달라 하네스별로 둔다. 이미 열린 채팅은 바꾸지 않는다. */
interface ChatDefaults {
  byHarness: Record<string, ChatSettings>;
  setDefaults(harness: string, settings: ChatSettings): void;
}

// 테스트(bun)에는 localStorage가 없다. 없으면 저장하지 않는다.
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

export const useChatDefaults = create<ChatDefaults>()(
  persist(
    (set) => ({
      byHarness: {},
      setDefaults: (harness, settings) => set((s) => ({ byHarness: { ...s.byHarness, [harness]: settings } })),
    }),
    {
      name: "gaon.chatDefaults",
      storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)),
      partialize: (s) => ({ byHarness: s.byHarness }),
    },
  ),
);

/**
 * 새로 여는 채팅의 설정. 정한 것이 없으면 undefined.
 * untrusted: 직접 고른 가지(남의 코드일 수 있다)로 여는 채팅. 전체 허용은 기본값으로 켜지 않는다.
 */
export const bypassByDefault = (harness: string) => useChatDefaults.getState().byHarness[harness]?.permissionMode === "bypassPermissions";

export function defaultSettings(harness: string, opts: { untrusted?: boolean } = {}): ChatSettings | undefined {
  const { permissionMode, ...rest } = useChatDefaults.getState().byHarness[harness] ?? {};
  const mode = opts.untrusted && permissionMode === "bypassPermissions" ? undefined : permissionMode;
  const settings: ChatSettings = { ...rest, ...(mode ? { permissionMode: mode } : {}) };
  return Object.values(settings).some(Boolean) ? settings : undefined;
}
