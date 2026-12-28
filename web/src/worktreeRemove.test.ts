import { expect, test } from "bun:test";
import { chatKey, fileRootKey, initialState, type State } from "./store";
import { worktreeBlock, worktreeTabs } from "./worktreeRemove";

const chat = (name: string | undefined, over: object = {}) => ({ messages: [], streaming: false, settings: {}, pendingPermissions: [], ...(name ? { worktree: { name } } : {}), ...over });
const state = (over: object = {}): State =>
  ({
    ...initialState(),
    workspaces: [{ id: "/w", dir: "/w", chats: ["c1", "c2", "c3"], activeChat: "c1" }],
    chats: { [chatKey("/w", "c1")]: chat(undefined), [chatKey("/w", "c2")]: chat("wt1"), [chatKey("/w", "c3")]: chat("wt1", { term: { id: "t3" } }) },
    ...over,
  }) as unknown as State;

test("그 worktree의 채팅·터미널·파일 탭만 고른다", () => {
  const layout = { root: { type: "leaf" as const, id: "p1" }, focused: "p1", panes: { p1: { active: 0, tabs: [{ kind: "file" as const, path: "a", worktree: "wt1" }, { kind: "file" as const, path: "a" }] } } };
  const tabs = worktreeTabs(state(), layout, "/w", "wt1");
  expect(tabs.chats).toEqual(["c2", "c3"]);
  expect(tabs.terms).toEqual(["t3"]);
  expect(tabs.files.map((f) => f.tab.path)).toEqual(["a"]);
});

test("변경·응답 중·끝나지 않은 목표·저장 안 한 파일이 있으면 이유를 알린다", () => {
  expect(worktreeBlock(state(), {}, "/w", "wt1")).toBeUndefined();
  expect(worktreeBlock(state({ worktrees: { "/w": { list: [{ name: "wt1", dirty: true }] } } }), {}, "/w", "wt1")).toContain("커밋하지 않은 변경");
  expect(worktreeBlock(state(), { t3: "working" }, "/w", "wt1")).toContain("응답 중");
  expect(worktreeBlock(state({ chats: { [chatKey("/w", "c2")]: chat("wt1", { streaming: true }) } }), {}, "/w", "wt1")).toContain("응답 중");
  expect(worktreeBlock(state({ goals: { [chatKey("/w", "c2")]: { status: "paused" } } }), {}, "/w", "wt1")).toContain("목표");
  expect(worktreeBlock(state({ goals: { [chatKey("/w", "c2")]: { status: "done" } } }), {}, "/w", "wt1")).toBeUndefined();
  expect(worktreeBlock(state({ drafts: { [fileRootKey("/w", "wt1")]: { a: { base: "1", text: "2" } } } }), {}, "/w", "wt1")).toContain("저장하지 않은");
});
