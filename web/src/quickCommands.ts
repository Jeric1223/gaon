import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export interface QuickCommand {
  id: string;
  name: string;
  command: string;
}

interface QuickCommands {
  /** 워크스페이스(폴더 경로)별 빠른 명령. 다음 실행에도 유지한다. */
  byWorkspace: Record<string, QuickCommand[]>;
  /** 이름과 명령이 비어 있지 않을 때만 저장하고 true. */
  add(workspaceId: string, name: string, command: string): boolean;
  remove(workspaceId: string, id: string): void;
}

// 테스트(bun)에는 localStorage가 없다. 없으면 저장하지 않는다.
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

/** 터미널에 자주 치는 명령. 사용자가 적은 글을 사용자 셸에 대신 쳐 줄 뿐 서버에서 따로 실행하지 않는다. */
export const useQuickCommands = create<QuickCommands>()(
  persist(
    (set) => ({
      byWorkspace: {},
      add(workspaceId, name, command) {
        const n = name.trim();
        const c = command.trim();
        if (!n || !c) return false;
        const item = { id: crypto.randomUUID(), name: n, command: c };
        set((s) => ({ byWorkspace: { ...s.byWorkspace, [workspaceId]: [...(s.byWorkspace[workspaceId] ?? []), item] } }));
        return true;
      },
      remove(workspaceId, id) {
        set((s) => ({ byWorkspace: { ...s.byWorkspace, [workspaceId]: (s.byWorkspace[workspaceId] ?? []).filter((q) => q.id !== id) } }));
      },
    }),
    { name: "gaon.quickCommands", storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)) },
  ),
);
