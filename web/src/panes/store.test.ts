import { expect, test } from "bun:test";
import { usePanes } from "./store";

test("openSsh: 원격 터미널 탭(Claude 세션 없이 ssh Host만)을 그 칸에 열고 활성으로 둔다", () => {
  usePanes.getState().sync("/w", ["c1"], [], "c1");
  const paneId = usePanes.getState().layouts["/w"]!.focused;
  usePanes.getState().openSsh("/w", paneId, "dev-box");
  const pane = usePanes.getState().layouts["/w"]!.panes[paneId]!;
  const tab = pane.tabs[pane.active]!;
  expect(tab).toMatchObject({ kind: "term", ssh: "dev-box" });
  expect("session" in tab).toBe(false);
});
