import { expect, test } from "bun:test";
import { dropAction } from "./groupDrag";

const groupOf = { "/a": "회사", "/b": "개인" };

test("그룹에 넣고 옮긴다. 자기 그룹에 놓으면 그대로", () => {
  expect(dropAction(groupOf, "/x", { kind: "group", name: "회사" })).toEqual({ type: "assign", name: "회사" });
  expect(dropAction(groupOf, "/a", { kind: "group", name: "개인" })).toEqual({ type: "assign", name: "개인" });
  expect(dropAction(groupOf, "/a", { kind: "group", name: "회사" })).toBeNull();
});

test("그룹 밖에 놓으면 빠진다. 그룹에 없던 것은 그대로", () => {
  expect(dropAction(groupOf, "/a", { kind: "out" })).toEqual({ type: "assign", name: null });
  expect(dropAction(groupOf, "/x", { kind: "out" })).toBeNull();
});

test("그룹에 없는 워크스페이스 위에 놓으면 새 그룹. 자기 자신 위는 그대로", () => {
  expect(dropAction(groupOf, "/x", { kind: "folder", dir: "/y" })).toEqual({ type: "new-group", with: "/y" });
  expect(dropAction(groupOf, "/a", { kind: "folder", dir: "/y" })).toEqual({ type: "new-group", with: "/y" });
  expect(dropAction(groupOf, "/x", { kind: "folder", dir: "/x" })).toBeNull();
});

test("같은 묶음의 가장자리에 놓으면 순서를 바꾼다. 다른 묶음이면 원래대로 넣거나 새 그룹", () => {
  expect(dropAction(groupOf, "/x", { kind: "folder", dir: "/y", place: "before" })).toEqual({ type: "reorder", target: "/y", after: false });
  const same = { "/a": "회사", "/b": "회사" };
  expect(dropAction(same, "/a", { kind: "folder", dir: "/b", place: "after" })).toEqual({ type: "reorder", target: "/b", after: true });
  expect(dropAction(groupOf, "/a", { kind: "folder", dir: "/b", place: "after" })).toEqual({ type: "assign", name: "개인" });
  expect(dropAction(groupOf, "/a", { kind: "folder", dir: "/y", place: "after" })).toEqual({ type: "new-group", with: "/y" });
  expect(dropAction(groupOf, "/x", { kind: "folder", dir: "/x", place: "after" })).toBeNull();
});
