import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

type ShellUi = {
  /** 오른쪽 패널은 하나만 연다. 설정에 다녀와도(Layout이 다시 그려져도) 그대로 둔다. */
  panel: "git" | "files" | null;
  /** 사이드바(워크스페이스 목록)를 접었는지. ⌘B. 다음 실행에도 유지한다. */
  sidebarHidden: boolean;
  setPanel(panel: "git" | "files" | null): void;
  toggleSidebar(): void;
};

export const useShellUi = create<ShellUi>()(
  persist(
    (set) => ({
      panel: null,
      sidebarHidden: false,
      setPanel: (panel) => set({ panel }),
      toggleSidebar: () => set((s) => ({ sidebarHidden: !s.sidebarHidden })),
    }),
    { name: "gaon.shell", storage: createJSONStorage(() => localStorage), partialize: (s) => ({ sidebarHidden: s.sidebarHidden }) },
  ),
);
