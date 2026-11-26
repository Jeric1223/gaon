import { expect, test } from "bun:test";
import { composeReview } from "./review";

test("코멘트를 파일·줄 순서로 묶어 에이전트에게 보낼 글로 만든다", () => {
  const text = composeReview([
    { id: "2", path: "b.ts", line: 3, side: "new", code: "const x = 1;", text: "이름을 바꿔 주세요" },
    { id: "1", path: "a.ts", line: 10, side: "new", code: "return y", text: "null이면?" },
    { id: "3", path: "a.ts", line: 2, side: "old", code: "gone()", text: "왜 지웠나요\n다시 넣어 주세요" },
  ]);
  expect(text).toBe(
    [
      "변경 사항에 남긴 코멘트입니다. 반영해 주세요.",
      "",
      "`a.ts:2` (지운 줄)",
      "> gone()",
      "왜 지웠나요\n다시 넣어 주세요",
      "",
      "`a.ts:10`",
      "> return y",
      "null이면?",
      "",
      "`b.ts:3`",
      "> const x = 1;",
      "이름을 바꿔 주세요",
    ].join("\n"),
  );
});

test("코멘트가 없으면 빈 글", () => {
  expect(composeReview([])).toBe("");
});
