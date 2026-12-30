import type { PaneLayout, PaneTab } from "./model";

export type CloseKey = Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "repeat" | "defaultPrevented">;

/** ⌘W. 한글 입력 상태에서는 key가 "ㅈ"일 수 있어 자리(code)로 본다. */
export function isCloseTabKey(e: CloseKey): boolean {
  return e.code === "KeyW" && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.repeat && !e.defaultPrevented;
}

/** 포커스된 칸에서 닫을 탭. 마지막 채팅 탭은 X 버튼처럼 닫지 않는다. */
export function closeTarget(l: PaneLayout, chatCount: number): { paneId: string; tab: PaneTab } | null {
  const pane = l.panes[l.focused];
  const tab = pane?.tabs[pane.active];
  if (!tab || (tab.kind === "chat" && chatCount <= 1)) return null;
  return { paneId: l.focused, tab };
}

/** 닫으면 끊기는 것이 있을 때 물어볼 말. 없으면 null. status "terminal"은 터미널로 보고 있는 채팅, DB 탭은 쿼리가 돌면 "working". */
export function closeWarning(tab: PaneTab, status: string): string | null {
  if (tab.kind === "term" && (tab.shell || tab.ssh)) return "이 터미널을 닫을까요? 실행 중인 작업이 종료됩니다.";
  if (tab.kind === "term" || status === "terminal") return "이 Claude 터미널을 닫을까요? 실행 중인 작업이 종료됩니다.";
  if (tab.kind === "db" && status === "working") return "쿼리가 도는 중입니다. 탭을 닫을까요? 쿼리를 중단합니다.";
  if (tab.kind === "chat" && (status === "working" || status === "waiting")) return "응답 중인 채팅을 닫을까요? 응답이 중단됩니다.";
  return null;
}
