import { expect, test } from "bun:test";
import { budgetBlock, cents } from "./budget";

test("남은 금액보다 큰 상한만 막고, 낮춘 값은 다시 막히지 않는다", () => {
  expect(budgetBlock(undefined, 100)).toBeUndefined();
  expect(budgetBlock(38.67)).toBeUndefined();
  expect(budgetBlock(38.67, 38.67)).toBeUndefined();
  expect(budgetBlock(38.67, 50)).toEqual({ reason: "오늘 남은 금액($38.67)보다 비용 상한이 큽니다", lowered: 38.67 });
  expect(budgetBlock(0, 1)?.lowered).toBeUndefined();
  expect(budgetBlock(0)?.reason).toContain("남은 금액이 없습니다");
  // 올림하지 않는다.
  expect(cents(12.3456)).toBe(12.34);
  expect(budgetBlock(12.3456, 20)?.lowered).toBe(12.34);
});

test("나누는 데 쓴 금액은 상한에서 뺀다", () => {
  expect(budgetBlock(10, 10.2, 0.2)).toBeUndefined();
  expect(budgetBlock(10, 30, 0.2)?.lowered).toBe(10.2);
  expect(budgetBlock(10, budgetBlock(10, 30, 0.2)!.lowered, 0.2)).toBeUndefined();
  expect(budgetBlock(10, 0.2, 0.2)?.reason).toContain("남지 않았습니다");
});
