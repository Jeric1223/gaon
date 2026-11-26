import { expect, test } from "bun:test";
import { pickLayout, restoreMsgs } from "./layoutSave";

test("pickLayout은 열린 폴더 순서와 활성 폴더만 남긴다", () => {
  const w = (id: string) => ({ id, dir: id, chats: ["c1"], activeChat: "c1" });
  expect(pickLayout({ workspaces: [w("/a"), w("/b")], activeWorkspace: "/a" })).toEqual({ dirs: ["/a", "/b"], active: "/a" });
});

test("restoreMsgs는 저장된 폴더를 열고 활성 폴더를 마지막에 열어 활성으로 만든다", () => {
  expect(restoreMsgs({ dirs: ["/a", "/b", "/c"], active: "/a" })).toEqual([
    { type: "workspace.open", dir: "/b" },
    { type: "workspace.open", dir: "/c" },
    { type: "workspace.open", dir: "/a" },
  ]);
});

test("저장된 폴더가 없으면 기본 폴더를 연다", () => {
  expect(restoreMsgs(null)).toEqual([{ type: "workspace.open" }]);
  expect(restoreMsgs({ dirs: [], active: null })).toEqual([{ type: "workspace.open" }]);
});
