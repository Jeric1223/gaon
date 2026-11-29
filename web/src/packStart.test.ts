import { expect, test } from "bun:test";
import { packNameFrom } from "./packStart";

test("팩 이름은 첫 문장 앞 20자이고 앞뒤 공백·줄바꿈은 뺀다", () => {
  expect(packNameFrom("  운동 기록  ")).toBe("운동 기록");
  expect(packNameFrom("내 원룸 3채 월세 입금이랑 공실 관리를 한 화면에서 보고 싶어요")).toBe("내 원룸 3채 월세 입금이랑 공실 관");
  expect(Array.from(packNameFrom("가".repeat(30)))).toHaveLength(20);
  expect(packNameFrom("첫 줄\n둘째 줄")).toBe("첫 줄");
});

test("이모지가 20자 경계에 걸려도 깨지지 않는다", () => {
  expect(packNameFrom("가".repeat(19) + "😀😀")).toBe("가".repeat(19) + "😀");
});
