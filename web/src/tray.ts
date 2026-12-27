import { goalMoving, goalNeedsUser } from "../../shared/goalNotice";
import { TRAY_MAX, type TrayItem } from "../../shared/tray";
import { chatTitle, goalLabel } from "./chatGroups";
import { chatKey, chatStatus, type State } from "./store";

const ORDER: TrayItem["kind"][] = ["waiting", "working", "unread"];

/** 메뉴 막대에 보여 줄 채팅. 채팅마다 가장 급한 상태 하나로만 넣고, 급한 것부터 줄 세운다. */
export function trayItems(s: State): TrayItem[] {
  const items = s.workspaces.flatMap((w) =>
    w.chats.flatMap((chatId): TrayItem[] => {
      const key = chatKey(w.id, chatId);
      const c = s.chats[key];
      const goal = s.goals[key];
      const status = chatStatus(c);
      const kind = status === "waiting" || goalNeedsUser(goal) ? "waiting" : status === "working" || goalMoving(goal) ? "working" : status === "unread" ? "unread" : undefined;
      if (!kind) return [];
      const detail = status === "waiting" ? "승인 대기" : kind === "unread" ? undefined : goalNeedsUser(goal) || goalMoving(goal) ? goalLabel(goal) : undefined;
      const folder = w.dir.split("/").filter(Boolean).pop() ?? w.id;
      return [{ kind, workspaceId: w.id, chatId, title: `${folder} · ${chatTitle(c)}`, ...(detail ? { detail } : {}) }];
    }),
  );
  return ORDER.flatMap((k) => items.filter((i) => i.kind === k)).slice(0, TRAY_MAX);
}
