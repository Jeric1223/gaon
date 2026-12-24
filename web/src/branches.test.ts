import { expect, test } from "bun:test";
import { worktreeNameFor } from "./branches";

test("가지 이름을 worktree 이름(영소문자·숫자·하이픈, 40자)으로: 원격 접두사는 떼고, 바꿔야 했으면 짧은 해시를 붙여 겹치지 않게", () => {
  expect(worktreeNameFor("only-remote", false)).toBe("only-remote");
  expect(worktreeNameFor("origin/only-remote", true)).toBe("only-remote");
  expect(worktreeNameFor("feature/Login_Fix", false)).toMatch(/^feature-login-fix-[a-z0-9]{6}$/);
  expect(worktreeNameFor("feature/a-b", false)).not.toBe(worktreeNameFor("feature-a/b", false));
  expect(worktreeNameFor("한글가지", false)).toMatch(/^b-[a-z0-9]{6}$/);
  expect(worktreeNameFor("x".repeat(60), false)).toMatch(/^x{33}-[a-z0-9]{6}$/);
  expect(worktreeNameFor("feature/demo", false)).toBe(worktreeNameFor("feature/demo", false));
});
