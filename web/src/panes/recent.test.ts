import { expect, test } from "bun:test";
import { initialLayout, openTab, splitPane, type PaneTab } from "./model";
import { recentTabs, stepIndex, touch } from "./recent";

const chat = (chatId: string): PaneTab => ({ kind: "chat", chatId });

test("touch는 키를 맨 앞으로 옮기고 개수를 제한한다", () => {
  expect(touch(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
  expect(touch(["a"], "a")).toEqual(["a"]);
  expect(touch(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
});

test("지금 탭 → 최근에 본 순서 → 나머지 순으로, 칸을 가리지 않고 모은다", () => {
  // p1: c1 c2 (c2 활성), p2: c3 (포커스)
  let l = initialLayout(["c1", "c2"], "c2");
  l = splitPane(l, "p1", "vertical", "p2", "s1", chat("c3"));
  const got = recentTabs(l, ["c:c1", "c:c3", "c:gone"]);
  expect(got.map((e) => [e.paneId, e.tab])).toEqual([
    ["p2", chat("c3")],
    ["p1", chat("c1")],
    ["p1", chat("c2")],
  ]);
});

test("같은 탭이 두 칸에 없으니 키 하나에 항목 하나", () => {
  const l = openTab(initialLayout(["c1"], "c1"), "p1", { kind: "file", path: "a.ts" });
  expect(recentTabs(l, []).length).toBe(2);
});

test("stepIndex는 양쪽 끝에서 돌아간다", () => {
  expect(stepIndex(0, 3, 1)).toBe(1);
  expect(stepIndex(2, 3, 1)).toBe(0);
  expect(stepIndex(0, 3, -1)).toBe(2);
  expect(stepIndex(0, 0, 1)).toBe(0);
});
