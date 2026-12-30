import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export const SIDEBAR_WIDTH = { min: 180, default: 232, max: 420 };

/** 채팅 배경에 앱 아이콘을 옅게 까는 자리. */
export type ChatIcon = "off" | "top-left" | "bottom-right";
/** 배경 아이콘의 한 변(px). */
export const CHAT_ICON_SIZE = { min: 120, default: 160, max: 480, step: 20 } as const;
/** 배경 아이콘의 진하기(%). 글을 읽는 데 걸리지 않게 위를 막는다. */
export const CHAT_ICON_OPACITY = { min: 5, default: 10, max: 40, step: 5 } as const;

type ShellUi = {
  /** 오른쪽 패널은 하나만 연다. 설정에 다녀와도(Layout이 다시 그려져도) 그대로 둔다. */
  panel: "git" | "files" | "inbox" | null;
  /** 사이드바(워크스페이스 목록)를 접었는지. ⌘B. 다음 실행에도 유지한다. */
  sidebarHidden: boolean;
  /** 사이드바 폭(px). 오른쪽 가장자리를 끌어 바꾼다. 다음 실행에도 유지한다. */
  sidebarWidth: number;
  /** 파일 편집기의 Vim 키. 설정 > 화면에서 켠다. 다음 실행에도 유지한다. */
  vimMode: boolean;
  /** 채팅 배경의 아이콘. 설정 > 화면에서 켠다. 다음 실행에도 유지한다. */
  chatIcon: ChatIcon;
  chatIconSize: number;
  chatIconOpacity: number;
  /** "가지 골라 새 채팅" 창. 저장하지 않는다. */
  branchPicker: boolean;
  /** "새 worktree" 창. 저장하지 않는다. */
  newWorktree: boolean;
  /** 워크스페이스별로 마지막에 고른 기준 가지("" = 지금 폴더의 HEAD). 다음 실행에도 유지한다. */
  worktreeBase: Record<string, string>;
  /** "새 브라우저 탭"·"새 Markdown" 창. 저장하지 않는다. */
  newItem: "browser" | "markdown" | null;
  setNewItem(item: "browser" | "markdown" | null): void;
  /** "새 빠른 명령" 창. 저장하지 않는다. */
  quickAdd: boolean;
  setPanel(panel: "git" | "files" | "inbox" | null): void;
  toggleSidebar(): void;
  setSidebarWidth(width: number): void;
  setVimMode(on: boolean): void;
  setChatIcon(place: ChatIcon): void;
  setChatIconSize(size: number): void;
  setChatIconOpacity(percent: number): void;
  setBranchPicker(open: boolean): void;
  setQuickAdd(open: boolean): void;
  setNewWorktree(open: boolean): void;
  setWorktreeBase(workspaceId: string, base: string): void;
};

// 테스트(bun)에는 localStorage가 없다. 없으면 저장하지 않는다.
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

export const useShellUi = create<ShellUi>()(
  persist(
    (set) => ({
      panel: null,
      sidebarHidden: false,
      sidebarWidth: SIDEBAR_WIDTH.default,
      vimMode: false,
      chatIcon: "off",
      chatIconSize: CHAT_ICON_SIZE.default,
      chatIconOpacity: CHAT_ICON_OPACITY.default,
      branchPicker: false,
      quickAdd: false,
      newWorktree: false,
      newItem: null,
      setNewItem: (newItem) => set({ newItem }),
      worktreeBase: {},
      setPanel: (panel) => set({ panel }),
      toggleSidebar: () => set((s) => ({ sidebarHidden: !s.sidebarHidden })),
      setSidebarWidth: (width) => set({ sidebarWidth: Math.round(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, width))) }),
      setChatIconOpacity: (percent) => set({ chatIconOpacity: Math.round(Math.min(CHAT_ICON_OPACITY.max, Math.max(CHAT_ICON_OPACITY.min, percent))) }),
      setVimMode: (vimMode) => set({ vimMode }),
      setChatIcon: (chatIcon) => set({ chatIcon }),
      setChatIconSize: (size) => set({ chatIconSize: Math.round(Math.min(CHAT_ICON_SIZE.max, Math.max(CHAT_ICON_SIZE.min, size))) }),
      setBranchPicker: (branchPicker) => set({ branchPicker }),
      setQuickAdd: (quickAdd) => set({ quickAdd }),
      setNewWorktree: (newWorktree) => set({ newWorktree }),
      setWorktreeBase: (workspaceId, base) => set((s) => ({ worktreeBase: { ...s.worktreeBase, [workspaceId]: base } })),
    }),
    {
      name: "gaon.shell",
      storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)),
      partialize: (s) => ({ sidebarHidden: s.sidebarHidden, sidebarWidth: s.sidebarWidth, vimMode: s.vimMode, chatIcon: s.chatIcon, chatIconSize: s.chatIconSize, chatIconOpacity: s.chatIconOpacity, worktreeBase: s.worktreeBase }),
    },
  ),
);
