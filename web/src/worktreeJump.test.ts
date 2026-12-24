import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { initialState, reduce, type LocalMsg } from "./store";
import { worktreeTargets } from "./worktreeJump";

const apply = (msgs: (ServerMsg | LocalMsg)[]) => msgs.reduce(reduce, initialState());
const open = (dir: string, chat?: true): ServerMsg => ({ type: "workspace.ready", dir, workspaceId: dir, ...(chat ? { chat } : {}) });
const wt = (name: string, dirty = false) => ({ name, branch: `gaon/${name}`, path: `/wt/${name}`, dirty });

test("모든 폴더 워크스페이스의 worktree를 모으고, 열린 채팅이 있으면 그 채팅을 붙인다", () => {
  const s = apply([
    open("/a"),
    open("/b"),
    { type: "worktrees", workspaceId: "/a", list: [wt("x", true), wt("y")] },
    { type: "worktrees", workspaceId: "/b", list: [wt("z")] },
    { type: "local.chat.new", workspaceId: "/a", chatId: "c2", worktree: "y" },
  ]);
  expect(worktreeTargets(s)).toEqual([
    { workspaceId: "/b", folder: "b", name: "z", branch: "gaon/z", dirty: false },
    { workspaceId: "/a", folder: "a", name: "y", branch: "gaon/y", dirty: false, chatId: "c2" },
    { workspaceId: "/a", folder: "a", name: "x", branch: "gaon/x", dirty: true },
  ]);
});

test("목록을 받기 전이라도 worktree에서 연 채팅은 보인다", () => {
  const s = apply([open("/a"), { type: "local.chat.new", workspaceId: "/a", chatId: "c1", worktree: "q" }]);
  expect(worktreeTargets(s)).toEqual([{ workspaceId: "/a", folder: "a", name: "q", branch: undefined, dirty: false, chatId: "c1" }]);
});

test("일반 채팅 워크스페이스는 빼다", () => {
  expect(worktreeTargets(apply([open("/c", true)]))).toEqual([]);
});
