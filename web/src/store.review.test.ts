// 리뷰 코멘트 고르기 창의 상태. 입력창에 채우기만 한다.
import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { initialState, reduce, type LocalMsg } from "./store";

const run = (msgs: (ServerMsg | LocalMsg)[], from = initialState()) => msgs.reduce(reduce, from);
const ready: ServerMsg = { type: "workspace.ready", dir: "/w", workspaceId: "/w" };
const base = () => run([ready]);
const chat = () => base().workspaces[0]!.activeChat;
const open = (chatId = chat()): LocalMsg => ({ type: "local.review.open", workspaceId: "/w", chatId });
const got: ServerMsg = { type: "git.prComments", workspaceId: "/w", result: { number: 7, comments: [{ id: 0, kind: "comment", author: "a", body: "첫째" }, { id: 1, kind: "comment", author: "a", body: "둘째" }] } };
const pick: LocalMsg = { type: "local.review.pick", workspaceId: "/w", id: 1 };
const fill: LocalMsg = { type: "local.review.fill", workspaceId: "/w" };

test("고른 것만 입력창에 채우고 창을 닫는다", () => {
  const s = run([open(), got, pick, fill], base());
  expect(s.composerFill!.text).toContain("둘째");
  expect(s.composerFill!.text).not.toContain("첫째");
  expect(s.reviewBox).toEqual({});
});

test("고른 것이 없으면 채우지 않고, 두 번 누르면 고른 것이 풀린다", () => {
  expect(run([open(), got, fill], base()).composerFill).toBeNull();
  expect(run([open(), got, pick, pick], base()).reviewBox["/w"]!.picked).toEqual([]);
});

test("창을 연 뒤 보던 채팅이 바뀌었으면 넣지 않는다", () => {
  const s = run([open("other"), got, pick, fill], base());
  expect(s.composerFill).toBeNull();
  expect(s.reviewBox["/w"]!.error).toContain("바뀌어");
});

test("터미널로 보는 중에는 넣지 않는다", () => {
  const chatId = chat();
  const s = run([open(), got, pick, { type: "local.chat.term", workspaceId: "/w", chatId, term: { id: "chat-1", session: "s" } }, fill], base());
  expect(s.composerFill).toBeNull();
  expect(s.reviewBox["/w"]!.error).toContain("터미널");
});

test("닫은 창에 늦게 온 답은 버리고, 실패는 이유를 둔다", () => {
  expect(run([open(), { type: "local.review.close", workspaceId: "/w" }, got], base()).reviewBox).toEqual({});
  expect(run([open(), { type: "git.prComments", workspaceId: "/w", error: "gh가 없음" }], base()).reviewBox["/w"]!.error).toBe("gh가 없음");
});
