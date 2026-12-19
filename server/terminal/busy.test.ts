import { expect, test } from "bun:test";
import { Terminals } from "./terminals";

test("셸 말고 다른 명령이 앞에서 도는 터미널만 센다", () => {
  const names = ["zsh", "-zsh", "sleep", "claude"];
  const t = new Terminals({ onData: () => {}, onExit: () => {} }, "/bin/zsh", () => ({ process: names.shift(), onData: () => {}, onExit: () => {}, write: () => {}, resize: () => {}, kill: () => {} }));
  for (const id of ["a", "b", "c", "d"]) t.open(id, "/w", "/w", 80, 24, { file: "x", args: [] });
  expect(t.busyCount()).toBe(2);
  t.closeAll();
  expect(t.busyCount()).toBe(0);
});
