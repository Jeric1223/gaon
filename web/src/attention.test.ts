import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { initialState, reduce, type LocalMsg, type State } from "./store";
import { nextAttention, workspaceAttention } from "./attention";

const apply = (msgs: (ServerMsg | LocalMsg)[], s: State = initialState()) => msgs.reduce(reduce, s);
const open = (dir: string): ServerMsg => ({ type: "workspace.ready", dir, workspaceId: dir });
const chat = (workspaceId: string, chatId: string): LocalMsg => ({ type: "local.chat.new", workspaceId, chatId });
const ask = (workspaceId: string, chatId: string, id: string): ServerMsg => ({ type: "permission.request", workspaceId, chatId, id, tool: "Bash" });
const done = (workspaceId: string, chatId: string): ServerMsg => ({ type: "chat.event", workspaceId, chatId, event: { type: "done" } });
const view = (s: State, id: string) => s.workspaces.find((w) => w.id === id)!;

/** /a: c1 승인 2건, c2 응답 중. /b: c3 안 읽은 완료. 지금 보는 곳은 /b의 c4. */
function busy(): State {
  return apply([
    open("/a"), chat("/a", "c1"), ask("/a", "c1", "p1"), ask("/a", "c1", "p2"),
    chat("/a", "c2"), { type: "local.user", text: "q", chatId: "c2" },
    open("/b"), chat("/b", "c3"), chat("/b", "c4"), done("/b", "c3"),
  ]);
}

test("워크스페이스마다 승인 대기 건수, 응답 중·안 읽은 채팅 수를 센다", () => {
  const s = busy();
  expect(workspaceAttention(s, view(s, "/a"))).toEqual({ waiting: 2, working: 1, unread: 0 });
  expect(workspaceAttention(s, view(s, "/b"))).toEqual({ waiting: 0, working: 0, unread: 1 });
});

test("다음으로 볼 채팅은 승인 대기가 먼저, 그다음 안 읽은 완료다", () => {
  const s = busy();
  expect(nextAttention(s)).toEqual({ workspaceId: "/a", chatId: "c1" });
});

test("지금 보는 채팅이 목록에 있으면 그다음 것으로 돌아가며 넘어간다", () => {
  let s = busy();
  s = apply([{ type: "local.workspace.select", id: "/a" }, { type: "local.chat.select", workspaceId: "/a", chatId: "c1" }], s);
  expect(nextAttention(s)).toEqual({ workspaceId: "/b", chatId: "c3" });
});

test("볼 것이 없거나 지금 보는 채팅 하나뿐이면 없다", () => {
  expect(nextAttention(apply([open("/a"), chat("/a", "c1")]))).toBeUndefined();
  const s = apply([open("/a"), chat("/a", "c1"), ask("/a", "c1", "p1")]);
  expect(nextAttention(s)).toBeUndefined();
});
