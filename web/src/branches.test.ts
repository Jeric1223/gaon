import { expect, test } from "bun:test";
import { worktreeNameFor } from "./branches";

test("가지 이름을 worktree 이름(영소문자·숫자·하이픈, 40자)으로: 원격 접두사는 뗀다", () => {
  expect(worktreeNameFor("feature/Login_Fix", false)).toBe("feature-login-fix");
  expect(worktreeNameFor("origin/only-remote", true)).toBe("only-remote");
  expect(worktreeNameFor("--weird//name--", false)).toBe("weird-name");
  expect(worktreeNameFor("한글가지", false)).toMatch(/^b-[a-z0-9]{6}$/);
  expect(worktreeNameFor("x".repeat(60), false)).toHaveLength(40);
});
