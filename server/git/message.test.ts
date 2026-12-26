import { expect, test } from "bun:test";
import { cleanMessage, commitPrompt, prPrompt, splitPr } from "./message";

test("commitPrompt: diff와 최근 제목을 넣는다", () => {
  const p = commitPrompt({ diff: "+hello", recent: ["feat: 로그인", "fix: 토큰"] });
  expect(p).toContain("+hello");
  expect(p).toContain("feat: 로그인");
});

test("cleanMessage: 코드 울타리·따옴표·앞뒤 공백을 걷어 낸다", () => {
  expect(cleanMessage("```\nfeat: a\n\nbody\n```")).toBe("feat: a\n\nbody");
  expect(cleanMessage('  "fix: b"  ')).toBe("fix: b");
  expect(cleanMessage("```text\nchore: c\n```\n")).toBe("chore: c");
});

test("PR 초안 지시문에 커밋과 diff를 싣는다", () => {
  const prompt = prPrompt({ commits: "- 로그인 고침", diff: "+const ok = true;" });
  expect(prompt).toContain("- 로그인 고침");
  expect(prompt).toContain("+const ok = true;");
});

test("PR 초안 응답은 첫 줄이 제목, 나머지가 본문이다. 감싼 울타리와 머리표는 걷는다", () => {
  expect(splitPr("```\n# 로그인 고침\n\n- 만료 처리\n- 테스트\n```")).toEqual({ title: "로그인 고침", body: "- 만료 처리\n- 테스트" });
  expect(splitPr("제목만")).toEqual({ title: "제목만", body: "" });
});
