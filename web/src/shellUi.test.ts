import { expect, test } from "bun:test";
import { useShellUi } from "./shellUi";

test("Vim 모드는 꺼진 채 시작하고 켜고 끌 수 있다", () => {
  expect(useShellUi.getState().vimMode).toBe(false);
  useShellUi.getState().setVimMode(true);
  expect(useShellUi.getState().vimMode).toBe(true);
  useShellUi.getState().setVimMode(false);
  expect(useShellUi.getState().vimMode).toBe(false);
});
