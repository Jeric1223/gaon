import type { ChatSettings, ClientMsg } from "../../shared/protocol";
import { type State, chatKey } from "./store";

/** sessionId가 있으면 그 세션을 이어 열어 지난 대화를 다시 받는다. 없으면(아직 보낸 글이 없으면) 빈 채팅으로 연다. */
export interface SavedChat {
  id: string;
  sessionId?: string;
  worktree?: string;
  /** 직접 고른 "기본"은 빈 객체로 남는다. */
  settings?: ChatSettings;
  /** 세션 id 없이 끊긴 대화가 있었다. */
  talked?: true;
  /** 직접 고른 가지라 전체 허용을 넣지 않았다(안내를 남긴다). */
  withheld?: true;
  title?: string;
  /** 업무 앱에서 가져온 글을 넣은 채팅. */
  outside?: true;
  /** 그 채팅을 연 하네스. 이 값이 생기기 전에 저장된 탭에는 없다(기본 하네스로 연다). */
  harness?: string;
  /** 터미널로 보던 채팅이면 그 터미널 id. 다시 켜도 터미널로 연다. */
  term?: string;
}

export interface SavedChats {
  list: SavedChat[];
  active: string;
}

/** 다음 실행 때 다시 열 워크스페이스와 그 채팅 탭. */
export interface SavedLayout {
  dirs: string[];
  active: string | null;
  /** 폴더별 채팅 탭(탭 순서). 이 키가 생기기 전에 저장된 값에는 없다. */
  chats?: Record<string, SavedChats>;
}

const KEY = "gaon.layout";

/** 채팅 하나를 다시 열 때 필요한 것. */
export function savedChat(s: Pick<State, "chats">, workspaceId: string, id: string): SavedChat {
  const c = s.chats[chatKey(workspaceId, id)];
  return { id, ...(c?.sessionId ? { sessionId: c.sessionId } : {}), ...(c?.worktree ? { worktree: c.worktree.name } : {}), ...(c && (c.chosen || Object.values(c.settings).some(Boolean)) ? { settings: c.settings } : {}), ...(c && !c.sessionId && (c.talked || c.messages?.length) ? { talked: true as const } : {}), ...(c?.withheld ? { withheld: true as const } : {}), ...(c?.outside ? { outside: true as const } : {}), ...(c?.title ? { title: c.title } : {}), ...(c?.harness ? { harness: c.harness } : {}), ...(c?.term ? { term: c.term.id } : {}) };
}

export function pickLayout(s: Pick<State, "workspaces" | "activeWorkspace" | "chats">): SavedLayout {
  const chats = Object.fromEntries(
    s.workspaces.map((w) => {
      const list = w.chats.map((id) => savedChat(s, w.id, id));
      return [w.dir, { list, active: w.activeChat }];
    }),
  );
  return { dirs: s.workspaces.map((w) => w.dir), active: s.workspaces.find((w) => w.id === s.activeWorkspace)?.dir ?? null, chats };
}

/** workspace.ready를 받은 폴더가 활성이 되므로 활성 폴더를 마지막에 연다. */
export function restoreMsgs(saved: SavedLayout | null): ClientMsg[] {
  if (!saved?.dirs.length) return [{ type: "workspace.open" }];
  const order = [...saved.dirs.filter((d) => d !== saved.active), ...saved.dirs.filter((d) => d === saved.active)];
  return order.map((dir) => ({ type: "workspace.open", dir }));
}

export function loadLayout(): SavedLayout | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as SavedLayout) : null;
  } catch {
    return null;
  }
}

let lastSaved = "";

/** 채팅 상태가 바뀔 때마다(응답 스트리밍 중에도) 불리므로 내용이 같으면 쓰지 않는다. */
export function saveLayout(l: SavedLayout): void {
  const raw = JSON.stringify(l);
  if (raw === lastSaved) return;
  lastSaved = raw;
  try {
    localStorage.setItem(KEY, raw);
  } catch {
    // 저장 공간을 쓸 수 없으면 다음 실행 때 기본 폴더로 시작한다.
  }
}
