import { goalAlert, goalMoving, goalNeedsUser } from "../../shared/goalNotice";
import type { Goal, ServerMsg } from "../../shared/protocol";
import { byChief, chiefReports } from "./chiefNotice";
import { chatKey, chatStatus, isVisibleChat, type State, covered } from "./store";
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

/** 알림에 적을 "폴더 · 채팅 이름". */
function whereOf(s: State, workspaceId: string, chatId: string): string {
  const w = s.workspaces.find((x) => x.id === workspaceId);
  const name = w?.dir.split("/").filter(Boolean).pop() ?? workspaceId;
  const i = w?.chats.indexOf(chatId) ?? -1;
  return `${name} · ${s.chats[chatKey(workspaceId, chatId)]?.title ?? `채팅${i >= 0 ? ` ${i + 1}` : ""}`}`;
}

const firstLine = (text: string | undefined, max: number) => (text?.trim().split("\n")[0] ?? "").slice(0, max);

/** 이 메시지로 OS 알림을 띄울지. 목표가 도는 채팅의 턴은 goalNotificationFor가 목표 상태로 대신 알린다. 보고 있는 채팅이면 창이 포커스를 잃었을 때만 알린다. 끝난 턴은 답의 요지와 한 일을 본문에 싣는다. */
export function notificationFor(m: ServerMsg, s: State, focused: boolean): ChatNotification | null {
  let title: string;
  if (m.type === "permission.request") title = `승인 필요: ${m.tool}`;
  else if (m.type === "chat.event" && m.event.type === "done") title = "응답 완료";
  else if (m.type === "chat.event" && m.event.type === "error") title = "오류로 멈춤";
  else return null;
  if (focused && isVisibleChat(s, m.workspaceId, m.chatId)) return null;
  const key = chatKey(m.workspaceId, m.chatId);
  if (chiefReports(s.chats[key]?.hosted, s.goals[key])) return null;
  if (m.type === "chat.event" && goalMoving(s.goals[key])) return null;
  const c = s.chats[key];
  const where = whereOf(s, m.workspaceId, m.chatId);
  const lines: string[] = [];
  if (m.type === "chat.event") {
    const { gist, work } = turnSummary(c?.messages ?? [], Date.now());
    lines.push(m.event.type === "error" ? (m.event.message.split("\n")[0] ?? "").slice(0, 120) : gist, work);
  }
  // 알림은 본문을 몇 줄만 보여 주므로 요지를 맨 앞에, 어느 채팅인지는 맨 뒤에 둔다.
  return { title, body: [...lines, where].filter(Boolean).join("\n"), workspaceId: m.workspaceId, chatId: m.chatId };
}

/** 목표가 답 대기·멈춤·실패·완료로 바뀐 순간의 알림. before는 이 메시지를 반영하기 전의 같은 목표. */
export function goalNotificationFor(g: Goal, before: Goal | undefined, s: State, focused: boolean): ChatNotification | null {
  // 비서가 돌리는 목표는 비서 소식이 알린다.
  if (byChief(g.chatId, s.chats[chatKey(g.workspaceId, g.chatId)]?.hosted)) return null;
  const title = goalAlert(before, g);
  // 비서 화면이 채팅을 덮고 있으면 보고 있는 것이 아니다.
  if (!title || (focused && !covered(s) && isVisibleChat(s, g.workspaceId, g.chatId))) return null;
  const why = g.status === "waiting-user" ? g.question : g.status === "paused" || g.status === "failed" ? g.pauseReason : undefined;
  const body = [firstLine(why, 120), firstLine(g.text, 100), whereOf(s, g.workspaceId, g.chatId)].filter(Boolean).join("\n");
  return { title, body, workspaceId: g.workspaceId, chatId: g.chatId, tag: `${g.id}\n${g.status}\n${g.updatedAt}` };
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

/**
 * 데스크톱 앱에 넘길 상태. badge는 사용자를 기다리는 채팅(승인 대기·읽지 않음·답이나 재개가 필요한 목표)과 안 읽은 비서 소식의 수,
 * responding은 응답 중인 채팅 수, drafts는 저장하지 않은 편집 수. 비서가 돌리는 목표의 답 대기·멈춤은 소식으로 세므로 채팅 쪽에서 또 세지 않는다.
 */
export function desktopStatus(s: State): { badge: number; responding: number; goals: number; drafts: number } {
  const keys = s.workspaces.flatMap((w) => w.chats.map((id) => ({ id, key: chatKey(w.id, id) })));
  const chats = keys.map(({ key }) => s.chats[key]);
  const badge = keys.filter(({ id, key }) => ["waiting", "unread"].includes(chatStatus(s.chats[key])) || (!byChief(id, s.chats[key]?.hosted) && goalNeedsUser(s.goals[key]))).length + (s.chief?.unread ?? 0);
  const goals = Object.values(s.goals).filter((g) => g.status === "scheduled" || g.status === "running" || g.status === "deciding" || g.status === "waiting-user").length;
  const drafts = Object.values(s.drafts).reduce((n, files) => n + Object.keys(files).length, 0);
  return { badge, responding: chats.filter((c) => c?.streaming).length, goals, drafts };
}
