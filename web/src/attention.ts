import { activeWorkspaceView, chatKey, chatStatus, useStore, type State, type WorkspaceView } from "./store";

/** 워크스페이스에서 사람이 볼 것: 승인을 기다리는 도구 호출 수, 응답 중·안 읽은 완료 채팅 수. */
export function workspaceAttention(s: State, w: WorkspaceView): { waiting: number; working: number; unread: number } {
  const chats = w.chats.map((id) => s.chats[chatKey(w.id, id)]);
  return {
    waiting: chats.reduce((n, c) => n + (c?.pendingPermissions.length ?? 0), 0),
    working: chats.filter((c) => chatStatus(c) === "working").length,
    unread: chats.filter((c) => chatStatus(c) === "unread").length,
  };
}

/** ⌘J로 갈 다음 채팅. 승인 대기를 먼저, 그다음 안 읽은 완료를 워크스페이스 순서대로 돌며 지금 보는 채팅 다음 것을 준다. */
export function nextAttention(s: State): { workspaceId: string; chatId: string } | undefined {
  const list = (["waiting", "unread"] as const).flatMap((status) =>
    s.workspaces.flatMap((w) => w.chats.filter((id) => chatStatus(s.chats[chatKey(w.id, id)]) === status).map((chatId) => ({ workspaceId: w.id, chatId }))),
  );
  const w = activeWorkspaceView(s);
  const at = list.findIndex((x) => x.workspaceId === w?.id && x.chatId === w.activeChat);
  const next = list[(at + 1) % list.length];
  return next && list.length > (at < 0 ? 0 : 1) ? next : undefined;
}

/** 다음으로 볼 채팅을 연다. 볼 것이 없으면 false. */
export function jumpToAttention(): boolean {
  const s = useStore.getState();
  const next = nextAttention(s);
  if (!next) return false;
  s.selectWorkspace(next.workspaceId);
  s.selectChat(next.chatId);
  return true;
}
