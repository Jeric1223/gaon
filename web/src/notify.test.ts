import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { initialState, reduce } from "./store";
import { desktopStatus, notificationFor } from "./notify";

const s = [
  { type: "workspace.ready", dir: "/p/app", workspaceId: "/p/app" },
  { type: "local.chatRequested" },
  { type: "local.chat.new", workspaceId: "/p/app", chatId: "c1" },
] as const;
const state = s.reduce((acc, m) => reduce(acc, m as ServerMsg), initialState());
const done = (chatId: string): ServerMsg => ({ type: "chat.event", workspaceId: "/p/app", chatId, event: { type: "done" } });

test("안 보고 있는 채팅이 끝나면 알림, 보고 있으면 창이 포커스를 잃었을 때만", () => {
  expect(notificationFor(done("main"), state, true)).toEqual({ title: "응답 완료", body: "app · 채팅 1", workspaceId: "/p/app", chatId: "main" });
  expect(notificationFor(done("c1"), state, true)).toBeNull();
  expect(notificationFor(done("c1"), state, false)?.body).toBe("app · 채팅 2");
});

test("끝난 턴의 요지와 한 일을 본문에 싣고, 사용자가 붙인 채팅 이름을 쓴다", () => {
  const at = (event: unknown) => ({ type: "chat.event", workspaceId: "/p/app", chatId: "main", event }) as ServerMsg;
  const s2 = ([
    { type: "local.chat.rename", workspaceId: "/p/app", chatId: "main", title: "로그인" },
    { type: "local.user", text: "고쳐 줘", chatId: "main" },
    at({ type: "tool", id: "t", name: "Edit", status: "started", input: { file_path: "/a" } }),
    at({ type: "tool", id: "t", name: "", status: "completed" }),
    at({ type: "text", text: "**오류**를 고쳤습니다." }),
    at({ type: "done" }),
  ] as Parameters<typeof reduce>[1][]).reduce(reduce, state);
  const body = notificationFor(done("main"), s2, true)!.body.split("\n");
  expect(body[0]).toBe("오류를 고쳤습니다.");
  expect(body[1]).toStartWith("파일 1개 수정 · ");
  expect(body[2]).toBe("app · 로그인");
});

test("오류·승인 요청도 알린다. 그 밖의 이벤트는 알리지 않는다", () => {
  const err: ServerMsg = { type: "chat.event", workspaceId: "/p/app", chatId: "main", event: { type: "error", kind: "limit", message: "한도" } };
  expect(notificationFor(err, state, true)).toMatchObject({ title: "오류로 멈춤", body: "한도\napp · 채팅 1" });
  const perm: ServerMsg = { type: "permission.request", workspaceId: "/p/app", chatId: "main", id: "1", tool: "Bash" };
  expect(notificationFor(perm, state, true)).toMatchObject({ title: "승인 필요: Bash" });
  const text: ServerMsg = { type: "chat.event", workspaceId: "/p/app", chatId: "main", event: { type: "text", text: "x" } };
  expect(notificationFor(text, state, false)).toBeNull();
});

test("독 배지는 승인 대기·읽지 않은 채팅 수, 응답 중인 채팅 수", () => {
  expect(desktopStatus(state)).toEqual({ badge: 0, responding: 0, goals: 0, drafts: 0 });
  const working = reduce(state, { type: "chat.user", workspaceId: "/p/app", chatId: "c1", text: "hi" });
  expect(desktopStatus(working)).toEqual({ badge: 0, responding: 1, goals: 0, drafts: 0 });
  const waiting = reduce(working, { type: "permission.request", workspaceId: "/p/app", chatId: "c1", id: "1", tool: "Bash" });
  expect(desktopStatus(waiting)).toEqual({ badge: 1, responding: 1, goals: 0, drafts: 0 });
  const unread = reduce(waiting, done("main"));
  expect(desktopStatus(unread)).toEqual({ badge: 2, responding: 1, goals: 0, drafts: 0 });
});

test("돌고 있거나 답을 기다리는 목표만 센다", () => {
  const goal = (chatId: string, status: string) => ({ type: "goal.update", goal: { id: chatId, workspaceId: "/p/app", chatId, status, createdAt: 1 } }) as ServerMsg;
  const s2 = [goal("a", "running"), goal("b", "waiting-user"), goal("c", "deciding"), goal("d", "paused"), goal("e", "done")].reduce(reduce, state);
  expect(desktopStatus(s2).goals).toBe(3);
});

test("저장하지 않은 편집은 모든 워크스페이스의 것을 센다(닫은 워크스페이스 포함)", () => {
  const edit = (workspaceId: string, path: string) => ({ type: "local.file.draft", workspaceId, path, draft: { base: "a", text: "b" } }) as const;
  const s2 = [edit("/p/app", "a.md"), edit("/p/app", "b.md"), edit("/closed", "a.md")].reduce(reduce, state);
  expect(desktopStatus(s2).drafts).toBe(3);
});
