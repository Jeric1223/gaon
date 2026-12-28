import { expect, test } from "bun:test";
import type { Goal, ServerMsg } from "../../shared/protocol";
import { chatGroups, chatTitle, workspaceSummary } from "./chatGroups";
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

test("진행 중인 목표가 있는 채팅 행은 목표 상태를 짧게 알려 주고, 끝난 목표는 표시하지 않는다", () => {
  const goal = { id: "g1", workspaceId: "/w", chatId: "main", cwd: "/w", text: "t", autonomy: "ask-user", model: "sonnet", step: 3, maxSteps: 30, costUsd: 0, status: "running", log: [], createdAt: 1, updatedAt: 1 } as const;
  const label = (status: Goal["status"]) => {
    const s = inW([{ type: "local.user", text: "q" }, { type: "goal.update", goal: { ...goal, status, log: [] } }]);
    return chatGroups(s, view(s))[0]!.chats[0]!.goal;
  };
  expect(label("running")).toBe("목표 3/30");
  expect(label("deciding")).toBe("목표 3/30");
  expect(label("waiting-user")).toBe("목표 답 대기");
  expect(label("paused")).toBe("목표 멈춤");
  expect(label("done")).toBeUndefined();
});

test("작업 현황은 변경 파일 수와 목표 비용 합계이고, 없으면 비워 둔다", () => {
  expect(workspaceSummary(inW([]), "/w")).toEqual({});
  const goal = (id: string, costUsd: number): Goal => ({ id, workspaceId: "/w", chatId: "main", cwd: "/w", text: "t", autonomy: "ask-user", model: "sonnet", step: 0, maxSteps: 30, costUsd, status: "done", log: [], createdAt: 0, updatedAt: 0 });
  const files = [{ path: "a", xy: " M" }, { path: "b", xy: "??" }];
  const s = inW([
    { type: "goal.list", workspaceId: "/w", goals: [goal("1", 0.25), goal("2", 0.17)] },
    { type: "git", workspaceId: "/w", status: { branch: "m", ahead: 0, behind: 0, files } },
  ]);
  expect(workspaceSummary(s, "/w")).toEqual({ changed: "2", cost: "$0.42" });
  const cut = reduce(s, { type: "git", workspaceId: "/w", status: { branch: "m", ahead: 0, behind: 0, files, truncated: true } });
  expect(workspaceSummary(cut, "/w").changed).toBe("2+");
});

test("채팅이 없는 worktree도 묶음으로 보이고, 붙인 이름과 가지가 실린다", () => {
  const s = reduce(initialState(), {
    type: "worktrees",
    workspaceId: "/w",
    list: [{ name: "ab12", branch: "gaon/ab12", path: "/wt/ab12", dirty: false, label: "연동건", untrusted: true }],
  });
  const w = { id: "/w", chats: [] } as unknown as Parameters<typeof chatGroups>[1];
  expect(chatGroups(s, w)).toEqual([{ chats: [] }, { worktree: "ab12", branch: "gaon/ab12", label: "연동건", untrusted: true, chats: [] }]);
});
