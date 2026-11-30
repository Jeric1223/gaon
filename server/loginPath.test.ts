import { expect, test } from "bun:test";
import { applyLoginPath } from "./loginPath";

const MARK = "__GAON_PATH__";
const shellOut = (p: string) => `rc 잡음\n${MARK}${p}${MARK}\n`;

test("로그인 셸의 PATH 항목 중 없는 것을 뒤에 붙이고, 기존 항목의 순서는 지킨다", () => {
  const env: NodeJS.ProcessEnv = { PATH: "/usr/bin:/bin" };
  applyLoginPath(env, () => shellOut("/Users/me/.nvm/versions/node/v24/bin:/usr/bin:/opt/homebrew/bin"));
  expect(env.PATH).toBe("/usr/bin:/bin:/Users/me/.nvm/versions/node/v24/bin:/opt/homebrew/bin");
});

test("셸 실행이 실패하거나 출력에 PATH 표식이 없으면 PATH를 그대로 둔다", () => {
  const a: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
  applyLoginPath(a, () => { throw new Error("timeout"); });
  expect(a.PATH).toBe("/usr/bin");
  const b: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
  applyLoginPath(b, () => "아무 표식 없는 출력");
  expect(b.PATH).toBe("/usr/bin");
});

test("PATH가 비어 있어도 로그인 셸의 PATH로 채운다", () => {
  const env: NodeJS.ProcessEnv = {};
  applyLoginPath(env, () => shellOut("/a:/b"));
  expect(env.PATH).toBe("/a:/b");
});
