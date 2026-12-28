import { expect, test } from "bun:test";
import { markdownName, matches } from "./addMenu";

test("낱말이 모두 있어야 맞고, Markdown 이름에는 .md를 붙인다", () => {
  expect(matches("claude 터미널", "새 Claude 터미널")).toBe(true);
  expect(matches("claude ssh", "새 Claude 터미널")).toBe(false);
  expect(matches("", "아무거나")).toBe(true);
  expect(markdownName(" 메모 ")).toBe("메모.md");
  expect(markdownName("a.MD")).toBe("a.MD");
  expect(markdownName("  ")).toBe("");
});
