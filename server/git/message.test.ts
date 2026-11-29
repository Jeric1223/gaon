import { expect, test } from "bun:test";
import { cleanMessage, commitPrompt } from "./message";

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
