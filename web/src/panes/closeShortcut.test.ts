import { expect, test } from "bun:test";
import { type CloseKey, closeTarget, closeWarning, isCloseTabKey } from "./closeShortcut";
import { initialLayout, openTab, splitPane } from "./model";

const key = (over: Partial<CloseKey> = {}): CloseKey => ({ code: "KeyW", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, defaultPrevented: false, ...over });

test("⌘W만 탭 닫기다(한글 입력 상태에서도 자리로 판단)", () => {
  expect(isCloseTabKey(key())).toBe(true);
  // ⌃W는 셸의 단어 지우기, ⇧⌘W는 창 닫기 메뉴 몫이다. 누르고 있어도 여러 탭을 닫지 않는다.
  for (const k of [{ metaKey: false, ctrlKey: true }, { shiftKey: true }, { altKey: true }, { repeat: true }, { code: "KeyR" }, { defaultPrevented: true }]) expect(isCloseTabKey(key(k))).toBe(false);
});

test("포커스된 칸의 보이는 탭을 닫는다", () => {
  const two = initialLayout(["main", "c1"], "c1");
  expect(closeTarget(two, 2)).toEqual({ paneId: "p1", tab: { kind: "chat", chatId: "c1" } });
  const split = splitPane(two, "p1", "vertical", "p2", "s1", { kind: "term", termId: "t1" });
  expect(closeTarget(split, 2)).toEqual({ paneId: "p2", tab: { kind: "term", termId: "t1" } });
});

test("마지막 채팅 탭과 빈 칸은 닫지 않는다(창도 닫지 않는다)", () => {
  const one = initialLayout(["main"]);
  expect(closeTarget(one, 1)).toBeNull();
  expect(closeTarget(splitPane(one, "p1", "vertical", "p2", "s1"), 1)).toBeNull();
  // 하나뿐인 채팅이어도 같은 칸의 터미널 탭은 닫는다.
  expect(closeTarget(openTab(one, "p1", { kind: "term", termId: "t1" }), 1)?.tab.kind).toBe("term");
});

test("끊기면 잃는 것이 있는 탭은 먼저 묻는다", () => {
  const chat = { kind: "chat", chatId: "main" } as const;
  expect(closeWarning(chat, "working")).toContain("응답");
  expect(closeWarning(chat, "waiting")).toContain("응답");
  expect(closeWarning(chat, "done")).toBeNull();
  expect(closeWarning({ kind: "term", termId: "t1" }, "idle")).toContain("터미널");
  expect(closeWarning({ kind: "pack", packId: "a", tabId: "b" }, "idle")).toBeNull();
  expect(closeWarning({ kind: "db", dbId: "d" }, "working")).toContain("쿼리");
  expect(closeWarning({ kind: "db", dbId: "d" }, "idle")).toBeNull();
});
