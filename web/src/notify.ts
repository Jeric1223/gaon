import type { ServerMsg } from "../../shared/protocol";
import { chatKey, chatStatus, isVisibleChat, type State } from "./store";

export interface ChatNotification {
  title: string;
  body: string;
  workspaceId: string;
  chatId: string;
}

/** 이 메시지로 OS 알림을 띄울지. 보고 있는 채팅이면 창이 포커스를 잃었을 때만 알린다. */
export function notificationFor(m: ServerMsg, s: State, focused: boolean): ChatNotification | null {
  let title: string;
  if (m.type === "permission.request") title = `승인 필요: ${m.tool}`;
  else if (m.type === "chat.event" && m.event.type === "done") title = "응답 완료";
  else if (m.type === "chat.event" && m.event.type === "error") title = "오류로 멈춤";
  else return null;
  if (focused && isVisibleChat(s, m.workspaceId, m.chatId)) return null;
  const w = s.workspaces.find((x) => x.id === m.workspaceId);
  const name = w?.dir.split("/").filter(Boolean).pop() ?? m.workspaceId;
  const i = w?.chats.indexOf(m.chatId) ?? -1;
  return { title, body: `${name} · 채팅${i >= 0 ? ` ${i + 1}` : ""}`, workspaceId: m.workspaceId, chatId: m.chatId };
}

/** 브라우저(Electron 렌더러 포함) 알림. 권한이 없으면 아무것도 하지 않는다. */
export function showNotification(n: ChatNotification, onClick: () => void) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const note = new Notification(n.title, { body: n.body, tag: `${n.workspaceId}\n${n.chatId}` });
  note.onclick = () => {
    window.focus();
    onClick();
    note.close();
  };
}

/** 사용자가 처음 메시지를 보낼 때(사용자 동작 안에서) 한 번 묻는다. */
export function askNotificationPermission() {
  if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission();
}

/** 데스크톱 앱에 넘길 상태. badge는 사용자를 기다리는 채팅(승인 대기·읽지 않음) 수, busy는 응답 중인 채팅이 있는지(잠자기 방지). */
export function desktopStatus(s: State): { badge: number; busy: boolean } {
  const chats = s.workspaces.flatMap((w) => w.chats.map((id) => s.chats[chatKey(w.id, id)]));
  const badge = chats.filter((c) => ["waiting", "unread"].includes(chatStatus(c))).length;
  return { badge, busy: chats.some((c) => c?.streaming) };
}
