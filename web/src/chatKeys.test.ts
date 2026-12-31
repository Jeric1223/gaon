import { expect, test } from "bun:test";
import { composeMessage } from "./attach";
import { ESC_WINDOW_MS, escStop, takeQueued } from "./chatKeys";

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

test("↑는 가장 최근 대기 메시지를 꺼내고 이미지를 첨부로 되살린다", () => {
  const images = [{ data: "aGk=", mediaType: "image/png" }];
  const got = takeQueued([{ text: "a" }, { text: "b", images }])!;
  expect(got).toMatchObject({ index: 1, text: "b", attachments: [{ kind: "image", name: "이미지 1" }] });
  // 다시 보내면 넣었던 그대로 나간다.
  expect(composeMessage(got.text, got.attachments)).toEqual({ text: "b", images });
});

test("대기열이 없으면 꺼낼 것이 없다", () => {
  expect(takeQueued([])).toBeNull();
});
