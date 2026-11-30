import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { chatGroups, chatTitle } from "./chatGroups";
import { initialState, reduce, type LocalMsg } from "./store";

const apply = (msgs: (ServerMsg | LocalMsg)[]) => msgs.reduce(reduce, initialState());
const inW = (msgs: (ServerMsg | LocalMsg)[]) => apply([{ type: "workspace.ready", dir: "/w", workspaceId: "/w" }, ...msgs]);
const view = (s: ReturnType<typeof initialState>) => s.workspaces[0]!;

test("채팅 제목은 첫 사용자 메시지의 첫 줄이고, 길면 잘라 …을 붙이며, 없으면 '새 채팅'이다", () => {
  const base = inW([]);
  const c = base.chats["/w\nmain"];
  expect(chatTitle(c)).toBe("새 채팅");
  const s = reduce(base, { type: "local.user", text: "  디바이스 로그 컬럼 정리해줘\n자세한 설명" });
  expect(chatTitle(s.chats["/w\nmain"])).toBe("디바이스 로그 컬럼 정리해줘");
  const long = reduce(base, { type: "local.user", text: "가".repeat(60) });
  expect(chatTitle(long.chats["/w\nmain"])).toBe("가".repeat(40) + "…");
});

test("worktree가 없는 채팅은 '기본' 그룹에, worktree 채팅은 이름별 그룹에 묶고 기본 그룹이 항상 먼저다", () => {
  let s = inW([
    { type: "local.chat.new", workspaceId: "/w", chatId: "c2", worktree: "ab12" },
    { type: "local.chat.new", workspaceId: "/w", chatId: "c3" },
    { type: "local.chat.new", workspaceId: "/w", chatId: "c4", worktree: "ab12" },
    { type: "local.chat.new", workspaceId: "/w", chatId: "c5", worktree: "zz99" },
  ]);
  s = reduce(s, { type: "chat.ready", workspaceId: "/w", chatId: "c2", worktree: { cwd: "/wt/ab12", branch: "gaon/ab12" } });
  const groups = chatGroups(s, view(s));
  expect(groups.map((g) => [g.worktree ?? null, g.branch ?? null, g.chats.map((c) => c.id)])).toEqual([
    [null, null, ["c3"]],
    ["ab12", "gaon/ab12", ["c2", "c4"]],
    ["zz99", null, ["c5"]],
  ]);
});

test("채팅 행은 상태와 고른 모델을 함께 준다", () => {
  let s = inW([{ type: "local.user", text: "q" }]);
  s = reduce(s, { type: "local.chat.configure", workspaceId: "/w", chatId: "main", settings: { model: "claude-sonnet-5-5" } });
  const row = chatGroups(s, view(s))[0]!.chats[0]!;
  expect(row).toMatchObject({ id: "main", title: "q", status: "working", model: "claude-sonnet-5-5" });
});
