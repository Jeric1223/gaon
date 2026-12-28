import { expect, test } from "bun:test";
import { shortcutFor } from "./shortcuts";

const key = (code: string, over = {}) => ({ code, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, defaultPrevented: false, ...over });

test("⌘T 새 채팅, ⌘D·⇧⌘D 칸 나누기, ⌘1~9 워크스페이스", () => {
  expect(shortcutFor(key("KeyT"))).toEqual({ type: "new-chat" });
  expect(shortcutFor(key("KeyD"))).toEqual({ type: "split", direction: "vertical" });
  expect(shortcutFor(key("KeyD", { shiftKey: true }))).toEqual({ type: "split", direction: "horizontal" });
  expect(shortcutFor(key("Digit1"))).toEqual({ type: "workspace", index: 0 });
  expect(shortcutFor(key("Digit9"))).toEqual({ type: "workspace", index: 8 });
});

test("⌘J는 다음으로 볼 채팅(승인 대기·안 읽은 완료)으로 간다", () => {
  expect(shortcutFor(key("KeyJ"))).toEqual({ type: "next-attention" });
  expect(shortcutFor(key("KeyJ", { shiftKey: true }))).toBeNull();
});

test("다른 조합·누르고 있기·이미 처리된 키는 지나친다", () => {
  for (const e of [key("KeyT", { metaKey: false }), key("KeyD", { altKey: true }), key("Digit1", { ctrlKey: true }), key("KeyT", { repeat: true }), key("KeyD", { defaultPrevented: true }), key("Digit0"), key("KeyK")]) {
    expect(shortcutFor(e)).toBeNull();
  }
});

test("⌥⌘T 터미널, ⇧⌘B 브라우저, ⌥⌘N Markdown. 편집기의 ⇧⌘M은 잡지 않는다", () => {
  expect(shortcutFor(key("KeyT", { altKey: true }))).toEqual({ type: "new-shell" });
  expect(shortcutFor(key("KeyB", { shiftKey: true }))).toEqual({ type: "new-browser" });
  expect(shortcutFor(key("KeyN", { altKey: true }))).toEqual({ type: "new-markdown" });
  expect(shortcutFor(key("KeyM", { shiftKey: true }))).toBeNull();
  expect(shortcutFor(key("KeyB"))).toBeNull();
  expect(shortcutFor(key("KeyM"))).toBeNull();
});

test("⇧⌘T는 방금 닫은 채팅 다시 열기다", () => {
  expect(shortcutFor(key("KeyT", { shiftKey: true }))).toEqual({ type: "reopen-chat" });
  expect(shortcutFor(key("KeyT", { shiftKey: true, altKey: true }))).toBeNull();
});
