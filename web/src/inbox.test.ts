import { expect, test } from "bun:test";
import type { Goal, ServerMsg } from "../../shared/protocol";
import { inboxItems } from "./inbox";
import { initialState, reduce, type LocalMsg } from "./store";

const apply = (msgs: (ServerMsg | LocalMsg)[], from = initialState()) => msgs.reduce(reduce, from);
const open = (dir: string): ServerMsg[] => [{ type: "workspace.ready", dir, workspaceId: dir }, { type: "chat.ready", workspaceId: dir, chatId: "main" }];
const ask = (id: string, workspaceId = "/a"): ServerMsg => ({ type: "permission.request", workspaceId, chatId: "main", id, tool: "Bash" });
const goal = (over: Partial<Goal> = {}): ServerMsg => ({ type: "goal.update", goal: { id: "g", workspaceId: "/a", chatId: "main", text: "목표", status: "waiting-user", question: "무엇을?", step: 0, maxSteps: 30, costUsd: 0, createdAt: 1, log: [], ...over } as Goal });
const keys = (s: ReturnType<typeof initialState>) => inboxItems(s).map((i) => i.key);

test("모든 워크스페이스의 요청과 목표의 질문을 온 순서로 모으고, 새 것은 끝에 붙는다", () => {
  let s = apply([...open("/a"), ...open("/b"), ask("1", "/b"), goal(), ask("2")]);
  expect(keys(s)).toEqual(["p:1", "g:g:무엇을?", "p:2"]);
  // 같은 질문의 목표 갱신은 자리를 바꾸지 않는다.
  s = apply([goal({ costUsd: 1 }), ask("3", "/b")], s);
  expect(keys(s)).toEqual(["p:1", "g:g:무엇을?", "p:2", "p:3"]);
  // 새 질문은 새 카드로 끝에.
  expect(keys(apply([goal({ question: "또?" })], s))).toEqual(["p:1", "p:2", "p:3", "g:g:또?"]);
});

test("답했거나 다른 곳에서 처리한 것, 연결이 끊긴 요청은 사라진다", () => {
  const s = apply([...open("/a"), ask("1"), ask("2"), goal()]);
  expect(keys(apply([{ type: "local.permission.answered", id: "1" }], s))).toEqual(["p:2", "g:g:무엇을?"]);
  expect(keys(apply([{ type: "permission.done", workspaceId: "/a", chatId: "main", id: "2" }], s))).toEqual(["p:1", "g:g:무엇을?"]);
  expect(keys(apply([goal({ status: "running", question: undefined })], s))).toEqual(["p:1", "p:2"]);
  expect(keys(apply([{ type: "local.connected", connected: false }], s))).toEqual(["g:g:무엇을?"]);
});

test("권한 요청 때문에 기다리는 목표는 한 번만 보이고, 닫은 워크스페이스의 것은 없다", () => {
  const s = apply([...open("/a"), ask("1"), goal({ question: undefined })]);
  expect(keys(s)).toEqual(["p:1"]);
  expect(keys(apply([ask("1")], s))).toEqual(["p:1"]);
  expect(keys(apply([goal(), { type: "workspace.closed", workspaceId: "/a" }], s))).toEqual([]);
});
