import { expect, test } from "bun:test";
import { initialState, reduce } from "./store";

test("worktree 준비 설정 응답을 워크스페이스별로 두고, 다시 열면 비운다", () => {
  const setup = { command: "bun install", files: [] };
  const s = reduce(initialState(), { type: "worktree.setup", workspaceId: "/w", setup, saved: true });
  expect(s.worktreeSetup["/w"]).toEqual({ setup, saved: true });
  expect(reduce(s, { type: "local.setup.open", workspaceId: "/w" }).worktreeSetup).toEqual({});
});
