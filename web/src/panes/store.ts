import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultSettings } from "../chatDefaults";
import { setRatio } from "../terminal/layout";
import { useZoom, zoomKey } from "../zoom";
import { type Edge, type PaneLayout, type PaneTab, closeTab, initialLayout, moveTab, openTab, reconcile, revealTab, splitPane, splitToEdge, showBeside } from "./model";

type PanesState = {
  /** 워크스페이스별 패널 배치. 다음 실행 때 그대로 연다(채팅 탭 id도 저장·복원된다, layoutSave.ts). */
  layouts: Record<string, PaneLayout>;
  /** 실제 채팅·팩 탭 목록에 배치를 맞춘다. 배치가 아직 없으면 채팅 탭을 모아 하나 만든다. */
  sync(workspaceId: string, chatIds: string[], packTabs: PaneTab[], activeChat: string): void;
  focus(workspaceId: string, paneId: string): void;
  activate(workspaceId: string, paneId: string, tab: PaneTab): void;
  reveal(workspaceId: string, paneId: string, tab: PaneTab): void;
  /** anchor 탭을 둔 채 tab을 옆에 보이게 한다. */
  showBeside(workspaceId: string, anchor: PaneTab, tab: PaneTab): void;
  close(workspaceId: string, paneId: string, tab: PaneTab): void;
  /** 숨기거나 지운 업무 앱의 탭을 모든 워크스페이스에서 뺀다. */
  closeApp(appId: string): void;
  split(workspaceId: string, paneId: string, direction: "vertical" | "horizontal"): void;
  /** index: to 패널에서 끼울 자리(없으면 맨 끝). */
  move(workspaceId: string, from: string, to: string, tab: PaneTab, index?: number): void;
  moveToEdge(workspaceId: string, from: string, target: string, edge: Edge, tab: PaneTab): void;
  resize(workspaceId: string, splitId: string, ratio: number): void;
  /** paneId에 Claude Code 터미널 탭을 새로 연다. resume을 주면 그 세션을 이어 연다. */
  openTerm(workspaceId: string, paneId: string, resume?: string): void;
  /** ~/.ssh/config의 Host로 원격 터미널 탭을 연다. */
  openSsh(workspaceId: string, paneId: string, host: string): void;
  /** 워크스페이스 폴더의 일반 로그인 셸 탭을 연다. */
  openShell(workspaceId: string, paneId: string): void;
  /** 데이터베이스 탭을 새로 연다. */
  openDb(workspaceId: string, paneId: string, dbId?: string): void;
  /** 셸이 끝난 터미널 탭을 모든 워크스페이스에서 뺀다. */
};

let seq = 1;
// 배치를 저장하므로 다시 켠 뒤 새로 만드는 칸·셸 id가 저장된 것과 겹치지 않게 시각을 섞는다.
const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}-${++seq}`;
const newTermId = () => newId("agent-");
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

export const usePanes = create<PanesState>()(persist((set) => {
  const update = (workspaceId: string, fn: (l: PaneLayout) => PaneLayout) =>
    set((s) => {
      const l = s.layouts[workspaceId];
      if (!l) return s;
      const next = fn(l);
      return next === l ? s : { layouts: { ...s.layouts, [workspaceId]: next } };
    });
  return {
    layouts: {},
    sync(workspaceId, chatIds, packTabs, activeChat) {
      set((s) => {
        const cur = s.layouts[workspaceId];
        const next = cur ? reconcile(cur, chatIds, packTabs) : initialLayout(chatIds, activeChat);
        return next === cur ? s : { layouts: { ...s.layouts, [workspaceId]: next } };
      });
    },
    focus: (w, paneId) => update(w, (l) => (l.focused === paneId || !l.panes[paneId] ? l : { ...l, focused: paneId })),
    activate: (w, paneId, tab) => update(w, (l) => openTab(l, paneId, tab)),
    reveal: (w, paneId, tab) => update(w, (l) => revealTab(l, paneId, tab)),
    showBeside: (w, anchor, tab) => update(w, (l) => showBeside(l, anchor, tab, newId("p"), newId("s"))),
    close: (w, paneId, tab) => {
      if (tab.kind === "term") useZoom.getState().drop(zoomKey("term", tab.termId));
      update(w, (l) => closeTab(l, paneId, tab));
    },
    closeApp: (appId) =>
      set((s) => ({
        layouts: Object.fromEntries(
          Object.entries(s.layouts).map(([w, l]) => [w, Object.keys(l.panes).reduce((next, paneId) => closeTab(next, paneId, { kind: "app", appId }), l)]),
        ),
      })),
    split: (w, paneId, direction) => update(w, (l) => splitPane(l, paneId, direction, newId("p"), newId("s"))),
    move: (w, from, to, tab, index) => update(w, (l) => moveTab(l, from, to, tab, index)),
    moveToEdge: (w, from, target, edge, tab) => update(w, (l) => splitToEdge(l, from, target, edge, newId("p"), newId("s"), tab)),
    resize: (w, splitId, ratio) => update(w, (l) => ({ ...l, root: setRatio(l.root, splitId, ratio) })),
    openTerm: (w, paneId, resume) => {
      const settings = defaultSettings("claude");
      update(w, (l) => openTab(l, paneId, { kind: "term", termId: newTermId(), session: resume ?? crypto.randomUUID(), ...(resume ? { resumed: true as const } : {}), ...(settings ? { settings } : {}) }));
    },
    openShell: (w, paneId) => update(w, (l) => openTab(l, paneId, { kind: "term", termId: newId("sh-"), shell: true })),
    openDb: (w, paneId, dbId = newId("db-")) => update(w, (l) => openTab(l, paneId, { kind: "db", dbId })),
    openSsh: (w, paneId, host) => update(w, (l) => openTab(l, paneId, { kind: "term", termId: newId("ssh-"), ssh: host })),
  };
}, {
  name: "gaon.panes",
  // 테스트(bun)에는 localStorage가 없다. 없으면 저장하지 않는다.
  storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)),
  partialize: (s) => ({ layouts: s.layouts }),
}));
