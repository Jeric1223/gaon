import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { initialState, reduce } from "./store";
import { trayItems } from "./tray";

const ev = (chatId: string, event: object) => ({ type: "chat.event", workspaceId: "/p/app", chatId, event }) as ServerMsg;
const user = (chatId: string, text: string) => ({ type: "chat.user", workspaceId: "/p/app", chatId, text }) as ServerMsg;
const goal = (chatId: string, status: string, o: object = {}) => ({ type: "goal.update", goal: { id: chatId, workspaceId: "/p/app", chatId, text: "t", step: 3, maxSteps: 30, status, createdAt: 1, updatedAt: 1, ...o } }) as unknown as ServerMsg;
const run = (...ms: ServerMsg[]) => trayItems([{ type: "workspace.ready", dir: "/p/app", workspaceId: "/p/app" } as ServerMsg, ...ms].reduce(reduce, initialState()));

test("확인 필요, 진행 중, 새 답 순서로 폴더·채팅 이름을 준다", () => {
  const items = run(user("a", "새 답"), ev("a", { type: "done" }), user("b", "도는 것"), user("c", "승인"), { type: "permission.request", workspaceId: "/p/app", chatId: "c", id: "1", tool: "Bash" } as ServerMsg);
  expect(items).toEqual([
    { kind: "waiting", workspaceId: "/p/app", chatId: "c", title: "app · 승인", detail: "승인 대기" },
    { kind: "working", workspaceId: "/p/app", chatId: "b", title: "app · 도는 것" },
    { kind: "unread", workspaceId: "/p/app", chatId: "a", title: "app · 새 답" },
  ]);
});

test("목표는 턴 사이에도 진행 중이고, 답 대기·한도 멈춤은 확인 필요다", () => {
  const kinds = (m: ServerMsg) => run(user("a", "목표"), m, ev("a", { type: "done" })).map((i) => [i.kind, i.detail]);
  expect(kinds(goal("a", "deciding"))).toEqual([["working", "목표 3/30"]]);
  expect(kinds(goal("a", "waiting-user", { question: "?" }))).toEqual([["waiting", "목표 답 대기"]]);
  // main은 보고 있는 채팅이라 안 읽음이 섞이지 않는다.
  const paused = (pauseReason: string) => run(user("main", "목표"), ev("main", { type: "done" }), goal("main", "paused", { pauseReason })).map((i) => [i.kind, i.detail]);
  expect(paused("비용 상한")).toEqual([["waiting", "목표 멈춤"]]);
  expect(paused("앱 재시작")).toEqual([["waiting", "목표 멈춤"]]);
  expect(paused("일시정지")).toEqual([]);
});
