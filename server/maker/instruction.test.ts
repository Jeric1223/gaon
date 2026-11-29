import { expect, test } from "bun:test";
import { packInstruction } from "./instruction";

test("팩 안내는 첫 문장 그대로인 팩 이름을 짧게 바꾸라고 알려 준다", () => {
  expect(packInstruction()).toContain("pack.json의 name");
  expect(packInstruction()).toContain("짧은 이름");
});
