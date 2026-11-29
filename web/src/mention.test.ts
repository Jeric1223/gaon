import { expect, test } from "bun:test";
import { insertMention, mentionQuery } from "./mention";

test("커서 바로 앞이 공백이나 맨 앞 뒤의 @단어면 검색어, 이메일·공백 뒤는 아니다", () => {
  expect(mentionQuery("@", 1)).toEqual({ start: 0, query: "" });
  expect(mentionQuery("이 파일 @web/sr 봐줘", 12)).toEqual({ start: 5, query: "web/sr" });
  expect(mentionQuery("a@b.com", 7)).toBeNull();
  expect(mentionQuery("@foo bar", 8)).toBeNull();
  expect(mentionQuery("@foo bar", 4)).toEqual({ start: 0, query: "foo" });
});

test("고른 경로로 @검색어를 바꾸고 뒤에 공백 하나(이미 있으면 그대로), 커서는 그 뒤", () => {
  expect(insertMention("이 파일 @web/sr 봐줘", { start: 5, query: "web/sr" }, "web/src/a.ts")).toEqual({ text: "이 파일 @web/src/a.ts 봐줘", caret: 19 });
  expect(insertMention("@", { start: 0, query: "" }, "README.md")).toEqual({ text: "@README.md ", caret: 11 });
});
