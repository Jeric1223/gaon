import type { CloseKey } from "./closeShortcut";

/** ⌘F. 한글 입력 상태에서도 되도록 자리(code)로 본다. 편집기처럼 먼저 처리한 곳이 있으면 지나친다. */
export function isFindKey(e: CloseKey): boolean {
  return e.code === "KeyF" && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.repeat && !e.defaultPrevented;
}
