import { expect, test } from "bun:test";
import { draftFor, recall, saveDraft } from "./promptHistory";

const sent = ["첫 질문", "둘째 질문", "셋째 질문"];

test("↑는 가장 최근 프롬프트부터 거슬러 올라가고 맨 처음에서 멈춘다", () => {
  let r = recall(sent, null, -1, "");
  expect(r).toEqual({ index: 2, text: "셋째 질문" });
  r = recall(sent, r!.index, -1, "");
  r = recall(sent, r!.index, -1, "");
  expect(r).toEqual({ index: 0, text: "첫 질문" });
  expect(recall(sent, 0, -1, "")).toEqual({ index: 0, text: "첫 질문" });
});

test("↓는 다시 내려오고, 최근 것을 지나면 고르기 전 쓰던 글로 돌아간다", () => {
  expect(recall(sent, 1, 1, "쓰던 글")).toEqual({ index: 2, text: "셋째 질문" });
  expect(recall(sent, 2, 1, "쓰던 글")).toEqual({ index: null, text: "쓰던 글" });
});

test("고르는 중이 아닐 때 ↓, 보낸 게 없을 때 ↑는 아무 일도 하지 않는다", () => {
  expect(recall(sent, null, 1, "")).toBeNull();
  expect(recall([], null, -1, "")).toBeNull();
});

test("초안은 채팅마다 따로 남고, 빈 글을 저장하면 지워진다", () => {
  saveDraft("ws\na", "a에 쓰던 글");
  saveDraft("ws\nb", "b에 쓰던 글");
  expect(draftFor("ws\na")).toBe("a에 쓰던 글");
  expect(draftFor("ws\nb")).toBe("b에 쓰던 글");
  saveDraft("ws\na", "");
  expect(draftFor("ws\na")).toBe("");
});
