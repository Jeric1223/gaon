// 앱을 다시 켠 뒤의 권한 기본값. 저장된 모양(gaon.layout의 chats)을 되살리고 서버의 chat.ready를 받는다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { useChatDefaults } from "./chatDefaults";
import { pickLayout, type SavedChat } from "./layoutSave";
import { initialState, reduce, selectChat } from "./store";

const DEFAULTS = { model: "opus", effort: "high", permissionMode: "bypassPermissions" as const };
beforeEach(() => useChatDefaults.setState({ byHarness: { claude: DEFAULTS } }));
afterEach(() => useChatDefaults.setState({ byHarness: {} }));

/** 저장된 탭 하나를 되살려 서버가 연 뒤의 채팅. */
function reopened(saved: SavedChat, ready: Partial<Extract<ServerMsg, { type: "chat.ready" }>> = {}) {
  let s = reduce(initialState(), { type: "workspace.ready", dir: "/w", workspaceId: "/w" });
  s = reduce(s, { type: "local.harness", id: "claude" });
  s = reduce(s, { type: "local.chats.restore", workspaceId: "/w", list: [saved], active: saved.id });
  s = reduce(s, { type: "chat.ready", workspaceId: "/w", chatId: saved.id, ...ready });
  return selectChat(s, saved.id);
}

test("설정 없이 저장된 빈 채팅은 지금의 기본값으로 열린다", () => {
  expect(reopened({ id: "c3" }).settings).toEqual(DEFAULTS);
  expect(reopened({ id: "main" }).settings).toEqual(DEFAULTS);
});

test("기본값이 없으면 그대로 둔다", () => {
  useChatDefaults.setState({ byHarness: {} });
  expect(reopened({ id: "c3" }).settings).toEqual({});
});

test("직접 고른 설정은 유지한다. 빈 '기본'도 저장했다 되살려도 그대로다", () => {
  expect(reopened({ id: "c3", settings: { permissionMode: "default" } }).settings).toEqual({ permissionMode: "default" });
  let s = reduce(initialState(), { type: "workspace.ready", dir: "/w", workspaceId: "/w" });
  s = reduce(s, { type: "local.chat.new", workspaceId: "/w", chatId: "c3" });
  s = reduce(s, { type: "local.chat.configure", workspaceId: "/w", chatId: "c3", settings: {} });
  const saved = pickLayout(s).chats!["/w"]!.list.find((c) => c.id === "c3")!;
  expect(saved.settings).toEqual({});
  expect(reopened(saved).settings).toEqual({});
});

test("대화가 있는 채팅은 올리지 않는다. 세션 id를 받기 전에 끊긴 대화도 같다", () => {
  expect(reopened({ id: "c3", sessionId: "s1" }).settings).toEqual({});
  let s = reduce(initialState(), { type: "workspace.ready", dir: "/w", workspaceId: "/w" });
  s = reduce(s, { type: "local.user", text: "첫 질문" });
  const saved = pickLayout(s).chats!["/w"]!.list[0]!;
  expect(saved.talked).toBe(true);
  expect(reopened(saved).settings).toEqual({});
});

test("폰·예약·비서·분업이 연 채팅과 끝나지 않은 목표가 있는 채팅에는 넣지 않는다", () => {
  for (const id of ["p1a2b3c", "sched-x-1", "chief-12345678", "sq-abc123-t1"]) expect(reopened({ id }).settings).toEqual({});
  expect(reopened({ id: "c3" }, { hasGoal: true }).settings).toEqual({});
  expect(reopened({ id: "c3" }, { hosted: true }).settings).toEqual({});
});

test("직접 고른 가지의 worktree는 전체 허용을 켜지 않고 이유를 남긴다. 알 수 없어도 같다", () => {
  const worktree = { cwd: "/wt", branch: "feat" };
  const safe = { model: "opus", effort: "high" };
  expect(reopened({ id: "c3", worktree: "ab" }, { worktree, untrusted: true })).toMatchObject({ settings: safe, withheld: true });
  // 서버가 worktree 정보를 주지 않으면 믿지 않는다.
  expect(reopened({ id: "c3", worktree: "ab" })).toMatchObject({ settings: safe, withheld: true });
  expect(reopened({ id: "c3", worktree: "ab" }, { worktree }).settings).toEqual(DEFAULTS);
  expect(reopened({ id: "c3", settings: safe, withheld: true, worktree: "ab" }, { worktree, untrusted: true }).withheld).toBe(true);
});

test("새로 여는 채팅도 서버가 믿지 않는 worktree라 하면 기본값의 전체 허용을 거둔다. 직접 고른 것은 둔다", () => {
  const ready = { type: "chat.ready" as const, workspaceId: "/w", chatId: "c2", worktree: { cwd: "/wt", branch: "b" }, untrusted: true as const };
  let s = reduce(initialState(), { type: "workspace.ready", dir: "/w", workspaceId: "/w" });
  s = reduce(s, { type: "local.harness", id: "claude" });
  s = reduce(s, { type: "local.chat.new", workspaceId: "/w", chatId: "c2", worktree: "ab", settings: DEFAULTS, defaulted: true });
  expect(selectChat(reduce(s, ready), "c2")).toMatchObject({ settings: { model: "opus", effort: "high" }, withheld: true });
  const picked = reduce(s, { type: "local.chat.configure", workspaceId: "/w", chatId: "c2", settings: DEFAULTS });
  expect(selectChat(reduce(picked, ready), "c2").settings).toEqual(DEFAULTS);
});
