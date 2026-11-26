import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { initialState, reduce } from "./store";
import { notificationFor } from "./notify";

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

test("오류·승인 요청도 알린다. 그 밖의 이벤트는 알리지 않는다", () => {
  const err: ServerMsg = { type: "chat.event", workspaceId: "/p/app", chatId: "main", event: { type: "error", kind: "limit", message: "한도" } };
  expect(notificationFor(err, state, true)?.title).toBe("오류로 멈춤");
  const perm: ServerMsg = { type: "permission.request", workspaceId: "/p/app", chatId: "main", id: "1", tool: "Bash" };
  expect(notificationFor(perm, state, true)).toMatchObject({ title: "승인 필요: Bash" });
  const text: ServerMsg = { type: "chat.event", workspaceId: "/p/app", chatId: "main", event: { type: "text", text: "x" } };
  expect(notificationFor(text, state, false)).toBeNull();
});
