import { expect, test } from "bun:test";
import { chatKey, initialState, reduce } from "./store";

test("worktree 준비 설정 응답을 워크스페이스별로 두고, 다시 열면 비운다", () => {
  const setup = { command: "bun install", files: [] };
  const s = reduce(initialState(), { type: "worktree.setup", workspaceId: "/w", setup, saved: true });
  expect(s.worktreeSetup["/w"]).toEqual({ setup, saved: true });
  expect(reduce(s, { type: "local.setup.open", workspaceId: "/w" }).worktreeSetup).toEqual({});
});

test("worktree 준비의 진행·실패를 채팅에 두고, 채팅이 열리면 지운다. 건너뛴 이유는 남긴다", () => {
  const at = { workspaceId: "/w", chatId: "sq-1", worktree: "one" };
  const chat = (s: ReturnType<typeof initialState>) => s.chats[chatKey("/w", "sq-1")]!;
  // 화면이 요청하지 않은 채팅(분업)도 생긴다.
  let s = reduce(initialState(), { type: "chat.setup", ...at, state: "running", message: "준비 명령 실행 중", output: "a" });
  expect(chat(s)).toMatchObject({ requested: true, ready: false, worktree: { name: "one" }, setup: { state: "running", output: "a" } });
  s = reduce(s, { type: "chat.setup", ...at, state: "failed", message: "실패" });
  expect(chat(s).setup).toEqual({ state: "failed", worktree: "one", message: "실패" });
  s = reduce(s, { type: "chat.setup", ...at, state: "done" });
  expect(chat(s).setup).toBeUndefined();
  s = reduce(s, { type: "chat.setup", ...at, state: "skipped", message: "실행하지 않았습니다" });
  s = reduce(s, { type: "chat.ready", workspaceId: "/w", chatId: "sq-1" });
  expect(chat(s)).toMatchObject({ ready: true, setup: { state: "skipped" } });
});

test("직접 고른 가지의 물음을 채팅에 두고, 다음 상태가 오면 바꾼다", () => {
  const at = { workspaceId: "/w", chatId: "c1", worktree: "br" };
  const ask = { id: "i", command: "bun install", files: [".env"], branch: "other", commit: "abc" };
  let s = reduce(initialState(), { type: "chat.setup", ...at, state: "ask", ask });
  expect(s.chats[chatKey("/w", "c1")]!.setup).toEqual({ state: "ask", worktree: "br", ask });
  s = reduce(s, { type: "chat.setup", ...at, state: "running" });
  expect(s.chats[chatKey("/w", "c1")]!.setup).toEqual({ state: "running", worktree: "br" });
});
