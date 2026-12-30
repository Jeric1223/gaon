import { expect, test } from "bun:test";
import { columnWidths, columnWindow, ROW_HEIGHT, rowWindow } from "./grid";

test("보이는 행만 그리고, 자리는 스크롤과 맞는다", () => {
  const w = rowWindow(10_000 * ROW_HEIGHT, 480, 100_000);
  expect(w.height).toBe(100_000 * ROW_HEIGHT);
  expect(w.from).toBeLessThanOrEqual(10_000);
  expect(w.to).toBeGreaterThanOrEqual(10_020);
  expect(w.to - w.from).toBeLessThan(60);
  expect(w.top).toBe(w.from * ROW_HEIGHT);
});

test("적은 행과 빈 표", () => {
  expect(rowWindow(0, 480, 3)).toEqual({ height: 3 * ROW_HEIGHT, from: 0, to: 3, top: 0 });
  expect(rowWindow(0, 480, 0)).toEqual({ height: 0, from: 0, to: 0, top: 0 });
  // 결과가 줄어 스크롤이 끝을 넘어도 마지막 행을 보인다.
  expect(rowWindow(1e9, 480, 100).to).toBe(100);
});

test("브라우저 높이 한계를 넘는 행 수도 끝까지 볼 수 있다", () => {
  const rows = 3_000_000;
  const { height } = rowWindow(0, 480, rows);
  expect(height).toBeLessThan(rows * ROW_HEIGHT);
  const end = rowWindow(height - 480, 480, rows);
  expect(end.to).toBe(rows);
  // 마지막 행의 아래 끝이 스크롤 영역의 끝과 맞는다.
  expect(end.top + (end.to - end.from) * ROW_HEIGHT).toBeCloseTo(height, 0);
  expect(rowWindow(0, 480, rows)).toMatchObject({ from: 0, top: 0 });
});

test("칸 너비는 이름과 값으로 정하고, 보이는 칸만 고른다", () => {
  const [a, b, c] = columnWidths(["id", "이름", "memo"], [["1", "가온가온가온", "x".repeat(500)], ["2", null, ""]]);
  expect(a).toBe(64);
  expect(b!).toBeGreaterThan(a!);
  expect(c).toBe(360);
  const lefts = Array.from({ length: 201 }, (_, i) => i * 100);
  const w = columnWindow(lefts, 5000, 800);
  expect(w.from).toBeLessThanOrEqual(50);
  expect(w.to).toBeGreaterThanOrEqual(58);
  expect(w.to - w.from).toBeLessThan(12);
  expect(columnWindow([0], 0, 800)).toEqual({ from: 0, to: 0 });
});
