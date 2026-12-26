// 고른 요소의 화면은 정한 채팅의 첨부에만 가고, 받지 못하는 채팅이면 이유를 알린다. 보내지 않는다.
import { expect, test } from "bun:test";
import { attachmentsFor, saveAttachments } from "./attachDrafts";
import { chatKey } from "./store";

const own = "./store?pickImage";
const { useStore } = (await import(own)) as typeof import("./store");
const image = { kind: "image", name: "고른 요소.png", mediaType: "image/png", data: "eA==" } as const;
const chat = (more: object) => Object.assign({}, useStore.getState().chats, more) as ReturnType<typeof useStore.getState>["chats"];

test("Claude 채팅에는 그 채팅의 첨부로만 간다", () => {
  useStore.setState({ harness: "claude", composerImages: {}, composerFor: {} });
  expect(useStore.getState().fillChat("/i", "two", "글", image)).toBeUndefined();
  expect(useStore.getState().composerImages).toEqual({ [chatKey("/i", "two")]: [image] });
  useStore.getState().takeComposerImages(chatKey("/i", "two"));
  expect(useStore.getState().composerImages).toEqual({});
});

test("Claude가 아닌 채팅에는 글만 넣고 이유를 돌려준다", () => {
  useStore.setState({ composerImages: {}, composerFor: {}, chats: chat({ [chatKey("/i", "cx")]: { harness: "codex" } }) });
  expect(useStore.getState().fillChat("/i", "cx", "글", image)).toContain("Claude 채팅에만");
  expect([useStore.getState().composerImages, useStore.getState().composerFor]).toEqual([{}, { [chatKey("/i", "cx")]: "글" }]);
});

test("터미널로 보는 채팅에는 첨부하지 않는다", () => {
  useStore.setState({ composerImages: {}, composerFor: {}, chats: chat({ [chatKey("/i", "t")]: { harness: "claude", term: { id: "t1" } } }) });
  expect(useStore.getState().fillChat("/i", "t", "글", image)).toContain("터미널");
  expect(useStore.getState().composerImages).toEqual({});
});

test("첨부는 채팅별로 남고 비우면 지워진다", () => {
  saveAttachments("a", [image]);
  expect([attachmentsFor("a"), attachmentsFor("b")]).toEqual([[image], []]);
  saveAttachments("a", []);
  expect(attachmentsFor("a")).toEqual([]);
});
