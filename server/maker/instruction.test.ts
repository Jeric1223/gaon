import { expect, test } from "bun:test";
import { packInstruction, toolInstruction } from "./instruction";

test("팩 안내는 첫 문장 그대로인 팩 이름을 짧게 바꾸라고 알려 준다", () => {
  expect(packInstruction()).toContain("pack.json의 name");
  expect(packInstruction()).toContain("짧은 이름");
});

test("도구 안내와 팩 안내는 끝에만 빈 줄이 있다(지난 대화에서 통째로 걷어낸다)", () => {
  for (const text of [toolInstruction("/w/.gaon/drafts/main", "/w/.gaon"), packInstruction(["a", "b"], "/w")]) {
    expect(text.indexOf("\n\n")).toBe(text.length - 2);
  }
  expect(toolInstruction("/w/.gaon/drafts/main", "/w/.gaon")).toContain("!`명령`");
  // 만든 뒤 같은 채팅에서 고칠 수 있게 옮겨지는 자리를 알려 준다.
  expect(toolInstruction("/w/.gaon/drafts/main", "/w/.gaon")).toContain("/w/.gaon/ 의 packs/<팩 id>/");
  expect(packInstruction(["a"], "/w")).toContain("/w/.gaon/packs/");
});
