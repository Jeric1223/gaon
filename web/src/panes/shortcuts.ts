import type { CloseKey } from "./closeShortcut";

export type Shortcut = { type: "new-shell" } | { type: "new-browser" } | { type: "new-markdown" } | { type: "new-chat" } | { type: "reopen-chat" } | { type: "next-attention" } | { type: "split"; direction: "vertical" | "horizontal" } | { type: "workspace"; index: number };

/** 채팅 칸의 단축키. 한글 입력 상태에서도 되도록 자리(code)로 본다. ⌘0·⌘+·⌘-는 확대·축소 메뉴 몫이다. */
export function shortcutFor(e: CloseKey): Shortcut | null {
  if (!e.metaKey || e.ctrlKey || e.repeat || e.defaultPrevented) return null;
  // ⌘T는 새 채팅, ⇧⌘T는 방금 닫은 채팅 다시 열기.
  // ⇧⌘M은 파일 편집기의 진단 창이라 Markdown은 ⌥⌘N이다(⌥⌘M은 macOS의 "모두 최소화").
  if (e.altKey) return e.shiftKey ? null : e.code === "KeyT" ? { type: "new-shell" } : e.code === "KeyN" ? { type: "new-markdown" } : null;
  if (e.shiftKey && e.code === "KeyT") return { type: "reopen-chat" };
  if (e.shiftKey && e.code === "KeyB") return { type: "new-browser" };
  if (e.code === "KeyD") return { type: "split", direction: e.shiftKey ? "horizontal" : "vertical" };
  if (e.shiftKey) return null;
  if (e.code === "KeyT") return { type: "new-chat" };
  if (e.code === "KeyJ") return { type: "next-attention" };
  const digit = /^Digit([1-9])$/.exec(e.code);
  return digit ? { type: "workspace", index: Number(digit[1]) - 1 } : null;
}
