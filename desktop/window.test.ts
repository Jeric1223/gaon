import { expect, test } from "bun:test";
import { showWindow } from "./window";

const fake = (o: { minimized?: boolean; destroyed?: boolean } = {}) => {
  const calls: string[] = [];
  const f = (name: string) => () => void calls.push(name);
  return { calls, win: { isDestroyed: () => !!o.destroyed, isMinimized: () => !!o.minimized, restore: f("restore"), show: f("show"), focus: f("focus") } };
};

test("숨긴 창은 띄우고 포커스를 준다", () => {
  const { calls, win } = fake();
  showWindow(win);
  expect(calls).toEqual(["show", "focus"]);
});

test("최소화한 창은 먼저 되돌리고, 없어진 창은 건드리지 않는다", () => {
  const a = fake({ minimized: true });
  showWindow(a.win);
  expect(a.calls).toEqual(["restore", "show", "focus"]);
  const b = fake({ destroyed: true });
  showWindow(b.win);
  expect(b.calls).toEqual([]);
});
