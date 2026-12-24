import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

type ShellUi = {
  /** 오른쪽 패널은 하나만 연다. 설정에 다녀와도(Layout이 다시 그려져도) 그대로 둔다. */
  panel: "git" | "files" | null;
  /** 사이드바(워크스페이스 목록)를 접었는지. ⌘B. 다음 실행에도 유지한다. */
  sidebarHidden: boolean;
  /** 파일 편집기의 Vim 키. 설정 > 화면에서 켠다. 다음 실행에도 유지한다. */
  vimMode: boolean;
  /** "가지 골라 새 채팅" 창. 저장하지 않는다. */
  branchPicker: boolean;
  /** "새 빠른 명령" 창. 저장하지 않는다. */
  quickAdd: boolean;
  setPanel(panel: "git" | "files" | null): void;
  toggleSidebar(): void;
  setVimMode(on: boolean): void;
  setBranchPicker(open: boolean): void;
  setQuickAdd(open: boolean): void;
};

// 테스트(bun)에는 localStorage가 없다. 없으면 저장하지 않는다.
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

export const useShellUi = create<ShellUi>()(
  persist(
    (set) => ({
      panel: null,
      sidebarHidden: false,
      vimMode: false,
      branchPicker: false,
      quickAdd: false,
      setPanel: (panel) => set({ panel }),
      toggleSidebar: () => set((s) => ({ sidebarHidden: !s.sidebarHidden })),
      setVimMode: (vimMode) => set({ vimMode }),
      setBranchPicker: (branchPicker) => set({ branchPicker }),
      setQuickAdd: (quickAdd) => set({ quickAdd }),
    }),
    {
      name: "gaon.shell",
      storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)),
      partialize: (s) => ({ sidebarHidden: s.sidebarHidden, vimMode: s.vimMode }),
    },
  ),
);
