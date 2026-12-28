import { expect, test } from "bun:test";
import { isFindKey } from "./findShortcut";

const key = (over = {}) => ({ code: "KeyF", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, defaultPrevented: false, ...over });

test("⌘F만 대화에서 찾기다. ⌃⌘F(전체 화면)·⇧⌘F·이미 처리된 키는 지나친다", () => {
  expect(isFindKey(key())).toBe(true);
  for (const over of [{ metaKey: false }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { repeat: true }, { defaultPrevented: true }, { code: "KeyG" }]) expect(isFindKey(key(over))).toBe(false);
});
