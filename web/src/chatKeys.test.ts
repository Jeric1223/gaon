import { expect, test } from "bun:test";
import { ESC_WINDOW_MS, escStop } from "./chatKeys";

const esc = { key: "Escape", isComposing: false, defaultPrevented: false, repeat: false };

test("Esc는 한 번이면 기다리고 시간 안에 다시 누르면 중단한다", () => {
  expect(escStop(esc, 0, 5000)).toBe("arm");
  expect(escStop(esc, 5000, 5000 + ESC_WINDOW_MS)).toBe("stop");
});

test("시간이 지난 두 번째 Esc는 다시 첫 번째다", () => {
  expect(escStop(esc, 5000, 5001 + ESC_WINDOW_MS)).toBe("arm");
});

test("메뉴를 닫은 Esc, 한글 조합 중, 누르고 있기, 다른 키는 세지 않는다", () => {
  for (const e of [{ defaultPrevented: true }, { isComposing: true }, { repeat: true }, { key: "Enter" }])
    expect(escStop({ ...esc, ...e }, 5000, 5100)).toBeNull();
});
