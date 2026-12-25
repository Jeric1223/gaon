import { expect, test } from "bun:test";
import type { ChatEvent, ServerMsg } from "../../shared/protocol";
import { rewindBlock } from "./rewind";
import { initialState, reduce, type LocalMsg } from "./store";

const run = (msgs: (ServerMsg | LocalMsg)[]) => msgs.reduce(reduce, initialState());
const ws = (dir = "/w", chat = false): ServerMsg => ({ type: "workspace.ready", dir, workspaceId: dir, ...(chat ? { chat: true as const } : {}) });
const newChat = (chatId: string, o: { harness?: string; worktree?: string; sessionId?: string } = {}): (ServerMsg | LocalMsg)[] => [
  { type: "local.chat.new", workspaceId: "/w", chatId, harness: "claude", ...o },
  { type: "chat.ready", workspaceId: "/w", chatId },
];
const user = (chatId: string): ServerMsg => ({ type: "chat.user", workspaceId: "/w", chatId, text: "글" });
const ev = (chatId: string, event: ChatEvent): ServerMsg => ({ type: "chat.event", workspaceId: "/w", chatId, event });
const messages = (s: ReturnType<typeof run>, chatId: string) => s.chats[`/w\n${chatId}`]!.messages;

test("checkpoint는 이번에 보낸 내 글에 붙고 지난 글의 것은 바꾸지 않는다", () => {
  const s = run([ws(), ...newChat("a"), user("a"), ev("a", { type: "checkpoint", uuid: "u-1" }), ev("a", { type: "text", text: "답" }), ev("a", { type: "done" }), user("a"), ev("a", { type: "checkpoint", uuid: "u-2" })]);
  expect(messages(s, "a").map((m) => [m.role, m.uuid])).toEqual([["user", "u-1"], ["assistant", undefined], ["user", "u-2"]]);
});

test("지난 대화의 내 글도 uuid를 가진다(갈라 연 채팅의 첫 턴 전에도 버튼이 켜진다)", () => {
  const s = run([ws(), { type: "local.chat.new", workspaceId: "/w", chatId: "f", harness: "claude" }, { type: "chat.transcript", workspaceId: "/w", chatId: "f", items: [{ type: "user", text: "글", uuid: "u-1" }, { type: "text", text: "답" }] }, { type: "chat.ready", workspaceId: "/w", chatId: "f" }]);
  expect(messages(s, "f")[0]!.uuid).toBe("u-1");
  expect(rewindBlock(s, "/w", "f")).toBeNull();
});

test("막는 이유: 응답 중, 같은 폴더의 다른 채팅, 다른 하네스, 일반 채팅", () => {
  const base = [ws(), ...newChat("a"), ...newChat("b")];
  expect(rewindBlock(run(base), "/w", "a")).toBeNull();
  const busy = run([...base, user("b")]);
  expect(rewindBlock(busy, "/w", "b")).toContain("응답이 끝난 뒤");
  expect(rewindBlock(busy, "/w", "a")).toContain("다른 채팅이 응답 중");
  // 다른 worktree는 다른 폴더다.
  expect(rewindBlock(run([ws(), ...newChat("a"), ...newChat("t", { worktree: "x" }), user("t")]), "/w", "a")).toBeNull();
  expect(rewindBlock(run([ws(), ...newChat("c", { harness: "codex" })]), "/w", "c")).toContain("Claude 채팅에서만");
  expect(rewindBlock(run([ws("/w", true), ...newChat("a")]), "/w", "a")).toContain("파일을 고치지 않는 채팅");
});

test("되돌리기 창: 다른 메시지의 늦은 답은 버리고, 미리보기 상태에서만 실행 중이 된다", () => {
  const open: LocalMsg = { type: "local.rewind.open", workspaceId: "/w", chatId: "a", uuid: "u-2" };
  const result = (uuid: string): ServerMsg => ({ type: "chat.rewind", workspaceId: "/w", chatId: "a", uuid, result: { state: "preview", files: ["a.txt"], insertions: 1, deletions: 0 } });
  expect(run([open, result("u-1")]).rewind?.result).toBeUndefined();
  expect(run([open, { type: "local.rewind.apply" }]).rewind?.applying).toBeUndefined();
  expect(run([open, result("u-2"), { type: "local.rewind.apply" }]).rewind?.applying).toBe(true);
  expect(run([open, { type: "local.rewind.close" }, result("u-2")]).rewind).toBeNull();
  expect(run([open, { type: "local.connected", connected: false }]).rewind).toBeNull();
});
