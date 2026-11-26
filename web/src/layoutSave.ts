import type { ClientMsg } from "../../shared/protocol";
import type { State } from "./store";

/** 다음 실행 때 다시 열 워크스페이스. 채팅 탭은 저장하지 않는다(지난 세션 메뉴로 이어 연다). */
export interface SavedLayout {
  dirs: string[];
  active: string | null;
}

const KEY = "gaon.layout";

export function pickLayout(s: Pick<State, "workspaces" | "activeWorkspace">): SavedLayout {
  return { dirs: s.workspaces.map((w) => w.dir), active: s.workspaces.find((w) => w.id === s.activeWorkspace)?.dir ?? null };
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

export function saveLayout(l: SavedLayout): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(l));
  } catch {
    // 저장 공간을 쓸 수 없으면 다음 실행 때 기본 폴더로 시작한다.
  }
}
