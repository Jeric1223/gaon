import { expect, test } from "bun:test";
import { bottomLabel, nextPinned } from "./stickToBottom";

const at = (top: number, height = 2000, client = 500) => ({ top, height, client });

test("위로 올리면 따라가지 않는다(조금만 올려도)", () => {
  expect(nextPinned(true, 1500, at(900))).toBe(false);
  expect(nextPinned(true, 1500, at(1490))).toBe(false);
});

test("맨 아래 근처로 내려오면 다시 따라간다", () => {
  expect(nextPinned(false, 900, at(1470))).toBe(true);
  expect(nextPinned(false, 1470, at(1500))).toBe(true);
});

test("중간에서 아래로 내리는 중이면 그대로 둔다", () => {
  expect(nextPinned(false, 300, at(600))).toBe(false);
});

test("글이 늘어 아래가 멀어진 것만으로는 끄지 않는다", () => {
  expect(nextPinned(true, 1500, at(1500, 2600))).toBe(true);
});

test("글이 줄어 위치가 당겨진 것은 올린 것으로 보지 않는다", () => {
  expect(nextPinned(true, 1500, at(1000, 1500))).toBe(true);
});

test("화면 밖에 답을 기다리는 요청이 있으면 버튼이 그 수를 알린다", () => {
  expect(bottomLabel(2)).toBe("답을 기다리는 요청 2개");
  expect(bottomLabel(0)).toBe("맨 아래로");
});
