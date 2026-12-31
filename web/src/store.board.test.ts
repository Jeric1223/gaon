// 작업 보드에서 하는 동작이 화면을 어떻게 두는지. 소켓은 없으므로 보내는 것은 버려진다.
import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { activeWorkspaceView, initialState, reduce, useStore, type LocalMsg } from "./store";

const state = () => useStore.getState();

function setup(dir: string) {
  const msgs: (ServerMsg | LocalMsg)[] = [
    { type: "workspace.ready", dir, workspaceId: dir },
    { type: "local.chats.restore", workspaceId: dir, list: [{ id: "old", sessionId: "s1", harness: "claude", title: "첫째" }], active: "old" },
    { type: "local.board", open: true },
  ];
  useStore.setState({ ...msgs.reduce(reduce, initialState()), harness: "claude" });
}

test("채팅이 열려 있으면 보드에 둔 채 재개하고, 없으면 그 채팅을 찾으러 간다", () => {
  setup("/board-a");
  state().moveGoal({ workspaceId: "/board-a", chatId: "old", goalId: "g" }, "resume");
  expect(state().boardOpen).toBe(true);
  state().moveGoal({ workspaceId: "/board-a", chatId: "gone", goalId: "g" }, "resume");
  expect([state().boardOpen, state().notice?.message]).toEqual([false, expect.stringContaining("닫혀 있습니다")]);
});

test("보드에서 시작하면 새 채팅을 만들고 보드는 열어 둔다", () => {
  setup("/board-b");
  state().startFromBoard({ text: "일" }, "t1");
  expect(activeWorkspaceView(state())!.chats).toHaveLength(2);
  expect(state().boardOpen).toBe(true);
});
