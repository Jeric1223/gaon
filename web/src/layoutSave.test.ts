import { expect, test } from "bun:test";
import { chatTitle } from "./chatGroups";
import { pickLayout, restoreMsgs } from "./layoutSave";
import { chatKey, initialState, reduce, selectChat } from "./store";

test("pickLayout은 열린 폴더 순서·활성 폴더와 폴더별 채팅 탭(세션 id·worktree)을 남긴다", () => {
  const w = (id: string, chats: string[], activeChat: string) => ({ id, dir: id, chats, activeChat });
  const s = initialState();
  const chats = {
    [chatKey("/a", "c1")]: { ...selectChat(s), sessionId: "s1" },
    [chatKey("/a", "c2")]: { ...selectChat(s), worktree: { name: "ab12", branch: "b" } },
  };
  expect(pickLayout({ workspaces: [w("/a", ["c1", "c2"], "c2"), w("/b", [], "main")], activeWorkspace: "/a", chats })).toEqual({
    dirs: ["/a", "/b"],
    active: "/a",
    chats: { "/a": { list: [{ id: "c1", sessionId: "s1" }, { id: "c2", worktree: "ab12" }], active: "c2" }, "/b": { list: [], active: "main" } },
  });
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

test("채팅 설정(모델·effort·권한 모드)은 저장했다가 되살린다", () => {
  const settings = { model: "opus", effort: "high", permissionMode: "acceptEdits" as const };
  const s = initialState();
  const w = { id: "/a", dir: "/a", chats: ["main"], activeChat: "main" };
  const saved = pickLayout({ workspaces: [w], activeWorkspace: "/a", chats: { [chatKey("/a", "main")]: { ...selectChat(s), settings } } });
  expect(saved.chats!["/a"]!.list).toEqual([{ id: "main", settings }]);
  const restored = reduce(reduce(s, { type: "workspace.ready", dir: "/a", workspaceId: "/a" }), { type: "local.chats.restore", workspaceId: "/a", ...saved.chats!["/a"]! });
  expect(selectChat(restored).settings).toEqual(settings);
});

test("채팅 이름은 바꾸면 제목이 되고 저장했다가 되살리며, 비우면 자동 제목으로 돌아간다", () => {
  const ready = reduce(initialState(), { type: "workspace.ready", dir: "/a", workspaceId: "/a" });
  const rename = (s: typeof ready, title: string) => reduce(s, { type: "local.chat.rename", workspaceId: "/a", chatId: "main", title });
  const named = rename(ready, "  로그 정리  ");
  expect(chatTitle(selectChat(named))).toBe("로그 정리");
  const saved = pickLayout(named);
  expect(saved.chats!["/a"]!.list).toEqual([{ id: "main", title: "로그 정리" }]);
  const restored = reduce(ready, { type: "local.chats.restore", workspaceId: "/a", ...saved.chats!["/a"]! });
  expect(chatTitle(selectChat(restored))).toBe("로그 정리");
  expect(chatTitle(selectChat(rename(named, "  ")))).toBe("새 채팅");
});

test("채팅의 하네스를 같이 저장한다(기본 하네스가 바뀌어도 그 하네스로 되살린다)", () => {
  const s = {
    workspaces: [{ id: "/w", dir: "/w", chats: ["a", "b"], activeChat: "a" }],
    activeWorkspace: "/w",
    chats: { [chatKey("/w", "a")]: { settings: {}, harness: "codex" }, [chatKey("/w", "b")]: { settings: {}, harness: "claude" } },
  } as unknown as Parameters<typeof pickLayout>[0];
  expect(pickLayout(s).chats!["/w"]!.list).toEqual([{ id: "a", harness: "codex" }, { id: "b", harness: "claude" }]);
});
