// 닫은 채팅 다시 열기(⇧⌘T).
import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { activeWorkspaceView, chatKey, initialState, reduce, useStore, type LocalMsg } from "./store";

const state = () => useStore.getState();
const tabs = () => activeWorkspaceView(state())!.chats;

/** 워크스페이스 dir에 채팅 c1·c2를 연 상태로 만든다. 소켓은 없으므로 보내는 것은 버려진다. */
function setup(dir: string, over: LocalMsg[] = []) {
  const msgs: (ServerMsg | LocalMsg)[] = [
    { type: "workspace.ready", dir, workspaceId: dir },
    { type: "local.chats.restore", workspaceId: dir, list: [{ id: "c1", sessionId: "s1", harness: "claude", title: "첫째" }, { id: "c2", sessionId: "s2", harness: "claude", title: "둘째" }], active: "c2" },
    ...over,
  ];
  useStore.setState(msgs.reduce(reduce, initialState()));
}

test("닫은 채팅을 나중에 닫은 것부터 같은 세션·이름으로 되살린다", () => {
  setup("/a");
  state().closeChat("c2");
  state().closeChat("c1");
  state().reopenChat();
  expect(tabs()).toEqual(["c1"]);
  state().reopenChat();
  expect(tabs()).toEqual(["c1", "c2"]);
  expect(activeWorkspaceView(state())!.activeChat).toBe("c2");
  expect(state().chats[chatKey("/a", "c2")]).toMatchObject({ sessionId: "s2", title: "둘째", stale: true });
});

test("닫은 것이 없으면 아무것도 바꾸지 않는다", () => {
  setup("/b");
  state().reopenChat();
  expect(tabs()).toEqual(["c1", "c2"]);
});

test("같은 id가 이미 열려 있으면 덮어쓰지 않고 새 id로 연다", () => {
  setup("/c");
  state().closeChat("c2");
  useStore.setState(reduce(state(), { type: "local.chat.new", workspaceId: "/c", chatId: "c2" }));
  state().reopenChat();
  expect(tabs()).toHaveLength(3);
  const id = activeWorkspaceView(state())!.activeChat;
  expect(id).not.toBe("c2");
  expect(state().chats[chatKey("/c", id)]!.sessionId).toBe("s2");
  expect(state().chats[chatKey("/c", "c2")]!.sessionId).toBeUndefined();
});
