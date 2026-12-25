import { afterEach, expect, test } from "bun:test";
import { defaultSettings, useChatDefaults } from "./chatDefaults";
import { usePanes } from "./panes/store";

afterEach(() => useChatDefaults.setState({ byHarness: {} }));

test("정한 것이 없거나 모두 비웠으면 undefined, 하네스마다 따로 둔다", () => {
  expect(defaultSettings("claude")).toBeUndefined();
  useChatDefaults.getState().setDefaults("claude", { model: "opus", effort: "high", permissionMode: "bypassPermissions" });
  expect(defaultSettings("claude")).toEqual({ model: "opus", effort: "high", permissionMode: "bypassPermissions" });
  expect(defaultSettings("codex")).toBeUndefined();
  useChatDefaults.getState().setDefaults("claude", { model: undefined });
  expect(defaultSettings("claude")).toBeUndefined();
});

test("직접 고른 가지로 여는 채팅은 전체 허용만 뺀다", () => {
  useChatDefaults.getState().setDefaults("claude", { model: "opus", permissionMode: "bypassPermissions" });
  expect(defaultSettings("claude", { untrusted: true })).toEqual({ model: "opus" });
  useChatDefaults.getState().setDefaults("claude", { permissionMode: "plan" });
  expect(defaultSettings("claude", { untrusted: true })).toEqual({ permissionMode: "plan" });
});

test("새 Claude 터미널 탭도 그때의 기본값을 갖는다", () => {
  useChatDefaults.getState().setDefaults("claude", { model: "opus" });
  usePanes.getState().sync("/d", ["main"], [], "main");
  usePanes.getState().openTerm("/d", "p1");
  expect(usePanes.getState().layouts["/d"]!.panes["p1"]!.tabs.at(-1)).toMatchObject({ kind: "term", settings: { model: "opus" } });
});
