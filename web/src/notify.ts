import type { ServerMsg } from "../../shared/protocol";
import { chiefReports } from "./chiefNotice";
import { chatKey, chatStatus, isVisibleChat, type State } from "./store";
import { turnSummary } from "./turnSummary";

export interface ChatNotification {
  title: string;
  body: string;
  workspaceId: string;
  chatId: string;
  /** 같은 tag의 알림은 새것이 앞의 것을 조용히 바꾼다. 없으면 채팅마다 하나. */
  tag?: string;
}

/** 사용자가 이 창을 보고 있다. */
export const windowFocused = (): boolean => typeof document === "undefined" || (!document.hidden && document.hasFocus());

/** 이 메시지로 OS 알림을 띄울지. 보고 있는 채팅이면 창이 포커스를 잃었을 때만 알린다. 끝난 턴은 답의 요지와 한 일을 본문에 싣는다. */
export function notificationFor(m: ServerMsg, s: State, focused: boolean): ChatNotification | null {
  let title: string;
  if (m.type === "permission.request") title = `승인 필요: ${m.tool}`;
  else if (m.type === "chat.event" && m.event.type === "done") title = "응답 완료";
  else if (m.type === "chat.event" && m.event.type === "error") title = "오류로 멈춤";
  else return null;
  if (focused && isVisibleChat(s, m.workspaceId, m.chatId)) return null;
  if (chiefReports(s.chats[chatKey(m.workspaceId, m.chatId)]?.hosted, s.goals[chatKey(m.workspaceId, m.chatId)])) return null;
  const w = s.workspaces.find((x) => x.id === m.workspaceId);
  const name = w?.dir.split("/").filter(Boolean).pop() ?? m.workspaceId;
  const i = w?.chats.indexOf(m.chatId) ?? -1;
  const c = s.chats[chatKey(m.workspaceId, m.chatId)];
  const where = `${name} · ${c?.title ?? `채팅${i >= 0 ? ` ${i + 1}` : ""}`}`;
  const lines: string[] = [];
  if (m.type === "chat.event") {
    const { gist, work } = turnSummary(c?.messages ?? [], Date.now());
    lines.push(m.event.type === "error" ? (m.event.message.split("\n")[0] ?? "").slice(0, 120) : gist, work);
  }
  // 알림은 본문을 몇 줄만 보여 주므로 요지를 맨 앞에, 어느 채팅인지는 맨 뒤에 둔다.
  return { title, body: [...lines, where].filter(Boolean).join("\n"), workspaceId: m.workspaceId, chatId: m.chatId };
}

/** 브라우저(Electron 렌더러 포함) 알림. 권한이 없으면 아무것도 하지 않는다. */
export function showNotification(n: Pick<ChatNotification, "title" | "body"> & Partial<ChatNotification>, onClick: () => void) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const note = new Notification(n.title, { body: n.body, tag: n.tag ?? `${n.workspaceId}\n${n.chatId}` });
  note.onclick = () => {
    // 숨긴 데스크톱 창은 window.focus()로 다시 뜨지 않아 메인에 맡긴다.
    window.gaon?.showWindow?.();
    window.focus();
    onClick();
    note.close();
  };
}

/** 사용자가 처음 메시지를 보낼 때(사용자 동작 안에서) 한 번 묻는다. */
export function askNotificationPermission() {
  if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission();
}

/** 데스크톱 앱에 넘길 상태. badge는 사용자를 기다리는 채팅(승인 대기·읽지 않음)과 안 읽은 비서 소식의 수, responding은 응답 중인 채팅 수, drafts는 저장하지 않은 편집 수. */
export function desktopStatus(s: State): { badge: number; responding: number; goals: number; drafts: number } {
  const chats = s.workspaces.flatMap((w) => w.chats.map((id) => s.chats[chatKey(w.id, id)]));
  const badge = chats.filter((c) => ["waiting", "unread"].includes(chatStatus(c))).length + (s.chief?.unread ?? 0);
  const goals = Object.values(s.goals).filter((g) => g.status === "scheduled" || g.status === "running" || g.status === "deciding" || g.status === "waiting-user").length;
  const drafts = Object.values(s.drafts).reduce((n, files) => n + Object.keys(files).length, 0);
  return { badge, responding: chats.filter((c) => c?.streaming).length, goals, drafts };
}
