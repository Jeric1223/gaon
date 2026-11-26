import { expect, test } from "bun:test";
import { type PaneNode, leaves, removeLeaf, setRatio, split } from "./layout";

const leaf = (id: string): PaneNode => ({ type: "leaf", id });

test("오른쪽으로 나누면 원래 칸이 왼쪽(first), 새 칸이 오른쪽(second)", () => {
  const root = split(leaf("a"), "a", "vertical", "b", "s1");
  expect(root).toEqual({ type: "split", id: "s1", direction: "vertical", ratio: 0.5, first: leaf("a"), second: leaf("b") });
  expect(leaves(root)).toEqual(["a", "b"]);
});

test("안쪽 칸을 나누면 그 칸만 바뀐다", () => {
  const root = split(split(leaf("a"), "a", "vertical", "b", "s1"), "b", "horizontal", "c", "s2");
  expect(leaves(root)).toEqual(["a", "b", "c"]);
  expect(root.type === "split" && root.second).toEqual({
    type: "split", id: "s2", direction: "horizontal", ratio: 0.5, first: leaf("b"), second: leaf("c"),
  });
});

test("칸을 지우면 부모 분할이 사라지고 형제가 그 자리를 차지한다", () => {
  const root = split(split(leaf("a"), "a", "vertical", "b", "s1"), "b", "horizontal", "c", "s2");
  expect(removeLeaf(root, "b")).toEqual({ type: "split", id: "s1", direction: "vertical", ratio: 0.5, first: leaf("a"), second: leaf("c") });
  expect(removeLeaf(root, "a")).toEqual(root.type === "split" ? root.second : null);
});

test("마지막 칸을 지우면 null", () => {
  expect(removeLeaf(leaf("a"), "a")).toBeNull();
});

test("비율은 해당 분할만 바뀌고 0.1~0.9로 묶인다", () => {
  const root = split(split(leaf("a"), "a", "vertical", "b", "s1"), "b", "horizontal", "c", "s2");
  const moved = setRatio(root, "s2", 0.3);
  expect(moved.type === "split" && moved.ratio).toBe(0.5);
  expect(moved.type === "split" && moved.second.type === "split" && moved.second.ratio).toBe(0.3);
  expect(setRatio(root, "s1", 2).type === "split" && (setRatio(root, "s1", 2) as { ratio: number }).ratio).toBe(0.9);
});
