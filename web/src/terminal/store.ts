import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ClientMsg, ServerMsg, TermProfile } from "../../../shared/protocol";
import { useZoom, zoomKey } from "../zoom";
import { BUSY_MS, TermActivity, type TermStatus } from "./activity";
import { type PaneNode, leaves, removeLeaf, setRatio, split } from "./layout";

/**
 * 하단 터미널 패널 상태. 워크스페이스마다 칸 배치가 따로 있고, 칸 id가 곧 서버 셸의 termId다.
 * 출력은 상태에 쌓지 않고 칸을 그리는 xterm에 바로 흘린다(listen). 화면이 다시 붙으면 서버가 replay를 보낸다.
 */
export interface TerminalLayout {
  root: PaneNode;
  active: string;
}

type Listener = (data: string, replay: boolean) => void;

interface TerminalState {
  open: boolean;
  /** 패널 높이(px). 위 경계를 끌어 바꾼다. */
  height: number;
  layouts: Record<string, TerminalLayout>;
  /** 서버에 워크스페이스가 열린 횟수. 재연결로 셸이 사라졌을 때 칸들이 이 값을 보고 term.open을 다시 보낸다. */
  generation: Record<string, number>;
  /** termId별 탭 상태 점(출력으로 추정). 저장하지 않는다. */
  activity: Record<string, TermStatus>;
  /** iTerm 프로필의 글꼴·색. 서버가 보내 주기 전이거나 없으면 null(앱 기본 모양). 저장하지 않는다. */
  profile: TermProfile | null;
  /** 셸이 스스로 끝난 칸(종료 코드). 칸은 남겨 두고 "다시 시작"을 보여 준다. 저장하지 않는다. */
  exited: Record<string, { code?: number }>;
  /** 칸마다 다시 시작한 횟수. 바뀌면 칸이 term.open을 다시 보낸다. 저장하지 않는다. */
  restarts: Record<string, number>;
  restart(termId: string): void;
  /** 빠른 명령: 패널을 열고 활성 칸(응답 중이거나 끝났으면 새로 나눈 칸)에 명령을 친다. */
  runCommand(workspaceId: string, command: string): void;
  workspaceReady(workspaceId: string): void;
  toggle(workspaceId: string): void;
  splitPane(workspaceId: string, direction: "vertical" | "horizontal"): void;
  closePane(workspaceId: string, termId: string): void;
  focusPane(workspaceId: string, termId: string): void;
  resizeSplit(workspaceId: string, splitId: string, ratio: number): void;
  setHeight(height: number): void;
  forgetWorkspace(workspaceId: string): void;
  listen(termId: string, cb: Listener): () => void;
  send(m: ClientMsg): void;
}

let sender: ((m: ClientMsg) => void) | undefined;
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const listeners = new Map<string, Listener>();
// 서버에 term.open을 보낸 칸과, 셸을 열기 전에 들어온 빠른 명령(열자마자 친다).
const opened = new Set<string>();
const pendingInput = new Map<string, string>();
let seq = 0;
const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;

/** 메인 스토어가 소켓을 만든 뒤 연결한다(서로 import하지 않으려고). */
export function bindTerminalSocket(send: (m: ClientMsg) => void): void {
  sender = send;
}

const trackers = new Map<string, TermActivity>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** 추정한 상태가 바뀌었을 때만 스토어를 고친다. 출력이 멈춘 뒤 한 번 더 봐서 응답 중을 푼다. */
function refreshActivity(termId: string): void {
  const t = trackers.get(termId);
  if (!t) return;
  const status = t.status(Date.now());
  if (useTerminals.getState().activity[termId] !== status) useTerminals.setState((s) => ({ activity: { ...s.activity, [termId]: status } }));
  clearTimeout(timers.get(termId));
  if (status === "working") timers.set(termId, setTimeout(() => refreshActivity(termId), BUSY_MS + 50));
}

function forgetActivity(termId: string): void {
  trackers.delete(termId);
  clearTimeout(timers.get(termId));
  timers.delete(termId);
  useTerminals.setState((s) => {
    const { [termId]: _, ...rest } = s.activity;
    return { activity: rest };
  });
}

/** 메인 스토어가 받은 term.* 메시지를 넘긴다. */
export function routeTerminal(m: Extract<ServerMsg, { type: "term.data" | "term.exit" }>): void {
  if (m.type === "term.data") {
    let t = trackers.get(m.termId);
    if (!t) trackers.set(m.termId, (t = new TermActivity()));
    t.onData(m.data, Date.now(), m.replay === true);
    refreshActivity(m.termId);
    return listeners.get(m.termId)?.(m.data, m.replay === true);
  }
  forgetActivity(m.termId);
  opened.delete(m.termId);
  useTerminals.setState((s) => ({ exited: { ...s.exited, [m.termId]: m.code === undefined ? {} : { code: m.code } } }));
}

function withoutPane(s: TerminalState, workspaceId: string, termId: string): Partial<TerminalState> {
  const l = s.layouts[workspaceId];
  if (!l) return {};
  const root = removeLeaf(l.root, termId);
  if (!root) {
    const { [workspaceId]: _, ...rest } = s.layouts;
    return { layouts: rest, open: false };
  }
  const active = l.active === termId ? leaves(root)[0]! : l.active;
  return { layouts: { ...s.layouts, [workspaceId]: { root, active } } };
}

// 패널 열림·높이·칸 배치는 다음 실행 때 그대로 연다. 칸 id로 term.open을 다시 보내면 서버가 새 셸을 띄운다.
export const useTerminals = create<TerminalState>()(persist((set, get) => {
  const update = (workspaceId: string, fn: (l: TerminalLayout) => TerminalLayout) =>
    set((s) => {
      const l = s.layouts[workspaceId];
      return l ? { layouts: { ...s.layouts, [workspaceId]: fn(l) } } : {};
    });
  return {
    open: false,
    height: 260,
    layouts: {},
    generation: {},
    activity: {},
    profile: null,
    exited: {},
    restarts: {},
    restart(termId) {
      set((s) => {
        const { [termId]: _, ...exited } = s.exited;
        return { exited, restarts: { ...s.restarts, [termId]: (s.restarts[termId] ?? 0) + 1 } };
      });
    },
    toggle(workspaceId) {
      set((s) => {
        // 다른 워크스페이스에서 열어 둔 패널이면 닫지 않고 이 워크스페이스의 칸을 연다.
        if (s.layouts[workspaceId]) return { open: !s.open };
        const id = newId("t");
        return { open: true, layouts: { ...s.layouts, [workspaceId]: { root: { type: "leaf", id }, active: id } } };
      });
    },
    splitPane(workspaceId, direction) {
      const id = newId("t");
      update(workspaceId, (l) => ({ root: split(l.root, l.active, direction, id, newId("s")), active: id }));
    },
    closePane(workspaceId, termId) {
      get().send({ type: "term.close", termId });
      opened.delete(termId);
      pendingInput.delete(termId);
      forgetActivity(termId);
      useZoom.getState().drop(zoomKey("term", termId));
      set((s) => withoutPane(s, workspaceId, termId));
    },
    focusPane(workspaceId, termId) {
      update(workspaceId, (l) => (l.active === termId ? l : { ...l, active: termId }));
    },
    resizeSplit(workspaceId, splitId, ratio) {
      update(workspaceId, (l) => ({ ...l, root: setRatio(l.root, splitId, ratio) }));
    },
    setHeight(height) {
      set({ height: Math.round(Math.min(Math.max(height, 120), window.innerHeight - 160)) });
    },
    workspaceReady: (workspaceId) => set((s) => ({ generation: { ...s.generation, [workspaceId]: (s.generation[workspaceId] ?? 0) + 1 } })),
    forgetWorkspace(workspaceId) {
      const gone = get().layouts[workspaceId];
      if (gone) useZoom.getState().drop(...leaves(gone.root).map((id) => zoomKey("term", id)));
      set((s) => {
        const { [workspaceId]: _, ...rest } = s.layouts;
        return { layouts: rest };
      });
    },
    listen(termId, cb) {
      listeners.set(termId, cb);
      return () => {
        if (listeners.get(termId) === cb) listeners.delete(termId);
      };
    },
    send(m) {
      if (m.type === "term.input") {
        trackers.get(m.termId)?.onInput(Date.now());
        refreshActivity(m.termId);
      }
      sender?.(m);
      if (m.type === "term.open") {
        opened.add(m.termId);
        const data = pendingInput.get(m.termId);
        pendingInput.delete(m.termId);
        if (data) get().send({ type: "term.input", termId: m.termId, data });
      }
    },
    runCommand(workspaceId, command) {
      const s = get();
      if (!s.layouts[workspaceId] || !s.open) s.toggle(workspaceId);
      const l = get().layouts[workspaceId]!;
      if (get().activity[l.active] === "working" || get().exited[l.active]) get().splitPane(workspaceId, "vertical");
      const target = get().layouts[workspaceId]!.active;
      const data = `${command}\r`;
      if (opened.has(target)) get().send({ type: "term.input", termId: target, data });
      else pendingInput.set(target, data);
    },
  };
}, {
  name: "gaon.terminal",
  // 테스트(bun)에는 localStorage가 없다. 없으면 저장하지 않는다.
  storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)),
  partialize: (s) => ({ open: s.open, height: s.height, layouts: s.layouts }),
}));
