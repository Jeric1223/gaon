import { expect, test } from "bun:test";
import { initialState, reduce, type State } from "./store";
import type { ServerMsg } from "../../shared/protocol";
import { statusItems } from "./statusBar";

const apply = (msgs: ServerMsg[], base: Partial<State> = {}) => msgs.reduce(reduce, { ...initialState(), ...base });
const open: ServerMsg = { type: "workspace.ready", dir: "/w", workspaceId: "/w" };

test("폴더 워크스페이스면 가지·앞뒤 커밋·변경 수·포트를 보여 준다", () => {
  const s = apply([
    open,
    { type: "git", workspaceId: "/w", status: { branch: "main", ahead: 2, behind: 1, files: [{ path: "a", xy: " M" }, { path: "b", xy: "??" }] } },
    { type: "ports", workspaceId: "/w", ports: [3000, 5173] },
    { type: "stats", cpu: 12.34, memMb: 640 },
  ], { connected: true });
  expect(statusItems(s)).toEqual({ connected: true, branch: "main", sync: "↑2 ↓1", changed: 2, ports: [3000, 5173], stats: "CPU 12% · 메모리 640MB" });
});

test("앞뒤 커밋이 없으면 sync는 비고, 저장소가 아니면 가지도 없다", () => {
  const s = apply([open, { type: "git", workspaceId: "/w", status: null }]);
  expect(statusItems(s)).toMatchObject({ connected: false, branch: undefined, sync: undefined, changed: 0, ports: [], stats: undefined });
  const t = apply([open, { type: "git", workspaceId: "/w", status: { branch: "dev", ahead: 0, behind: 0, files: [] } }]);
  expect(statusItems(t)).toMatchObject({ branch: "dev", sync: undefined });
});

test("일반 채팅 워크스페이스는 git·포트를 보이지 않는다", () => {
  const s = apply([{ type: "workspace.ready", dir: "/c", workspaceId: "/c", chat: true }, { type: "ports", workspaceId: "/c", ports: [1] }]);
  expect(statusItems(s)).toMatchObject({ branch: undefined, ports: [] });
});

test("메모리가 1GB를 넘으면 GB로 줄인다", () => {
  expect(statusItems(apply([{ type: "stats", cpu: 150, memMb: 2150 }])).stats).toBe("CPU 150% · 메모리 2.1GB");
});

test("보고 있는 채팅이 worktree에서 돌면 그 가지를 따로 보여 준다", () => {
  const s = apply([open, { type: "local.chat.new", workspaceId: "/w", chatId: "c2", worktree: "x" } as never, { type: "chat.ready", workspaceId: "/w", chatId: "c2", worktree: { cwd: "/wt/x", branch: "gaon/x" } }]);
  expect(statusItems(s).worktree).toBe("gaon/x");
  expect(statusItems(apply([open])).worktree).toBeUndefined();
});
