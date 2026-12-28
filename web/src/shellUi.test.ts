import { expect, test } from "bun:test";
import { useShellUi } from "./shellUi";

test("Vim 모드는 꺼진 채 시작하고 켜고 끌 수 있다", () => {
  expect(useShellUi.getState().vimMode).toBe(false);
  useShellUi.getState().setVimMode(true);
  expect(useShellUi.getState().vimMode).toBe(true);
  useShellUi.getState().setVimMode(false);
  expect(useShellUi.getState().vimMode).toBe(false);
});

test("채팅 배경 아이콘은 꺼진 채 시작하고 고른 자리를 저장한다", () => {
  expect(useShellUi.getState().chatIcon).toBe("off");
  useShellUi.getState().setChatIcon("top-left");
  expect(useShellUi.persist.getOptions().partialize!(useShellUi.getState())).toMatchObject({ chatIcon: "top-left" });
  useShellUi.getState().setChatIcon("off");
});

test("배경 아이콘 크기는 범위를 벗어나지 않고 저장한다", () => {
  const { setChatIconSize } = useShellUi.getState();
  expect(useShellUi.getState().chatIconSize).toBe(160);
  setChatIconSize(9999);
  expect(useShellUi.getState().chatIconSize).toBe(480);
  setChatIconSize(0);
  expect(useShellUi.getState().chatIconSize).toBe(120);
  setChatIconSize(300);
  expect(useShellUi.persist.getOptions().partialize!(useShellUi.getState())).toMatchObject({ chatIconSize: 300 });
  setChatIconSize(160);
});

test("배경 아이콘 진하기는 범위를 벗어나지 않고 저장한다", () => {
  const { setChatIconOpacity } = useShellUi.getState();
  expect(useShellUi.getState().chatIconOpacity).toBe(10);
  setChatIconOpacity(100);
  expect(useShellUi.getState().chatIconOpacity).toBe(40);
  setChatIconOpacity(0);
  expect(useShellUi.getState().chatIconOpacity).toBe(5);
  setChatIconOpacity(25);
  expect(useShellUi.persist.getOptions().partialize!(useShellUi.getState())).toMatchObject({ chatIconOpacity: 25 });
  setChatIconOpacity(10);
});

test("사이드바 폭은 범위를 벗어나지 않는다", () => {
  const { setSidebarWidth } = useShellUi.getState();
  expect(useShellUi.getState().sidebarWidth).toBe(232);
  setSidebarWidth(300.6);
  expect(useShellUi.getState().sidebarWidth).toBe(301);
  setSidebarWidth(0);
  expect(useShellUi.getState().sidebarWidth).toBe(180);
  setSidebarWidth(2000);
  expect(useShellUi.getState().sidebarWidth).toBe(420);
  setSidebarWidth(232);
});
