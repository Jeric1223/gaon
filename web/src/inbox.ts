// "답할 것": 이 창에 열린 워크스페이스의 권한 요청·질문과 목표의 질문을 온 순서로 모은다.
// 금융 팩의 승인(approval.*)은 읽지 않는다. 그것은 승인 창에서만 한다.
import type { Goal } from "../../shared/protocol";
import { chatKey, type Permission, type State } from "./store";

export type InboxItem = { key: string; at: number; workspaceId: string; chatId: string } & ({ kind: "permission"; permission: Permission } | { kind: "goal"; goal: Goal });

export function inboxItems(s: Pick<State, "workspaces" | "chats" | "goals" | "goalAsked">): InboxItem[] {
  const items = new Map<string, InboxItem>();
  for (const w of s.workspaces) {
    for (const chatId of w.chats) {
      for (const p of s.chats[chatKey(w.id, chatId)]?.pendingPermissions ?? []) {
        const key = `p:${p.id}`;
        items.set(key, { kind: "permission", key, at: p.at, workspaceId: w.id, chatId, permission: p });
      }
    }
  }
  const open = new Set(s.workspaces.map((w) => w.id));
  // 목표가 권한 요청 때문에 기다릴 때는 question이 없어 권한 카드 하나만 나온다.
  for (const g of Object.values(s.goals)) {
    if (g.status !== "waiting-user" || !g.question || !open.has(g.workspaceId)) continue;
    // 질문이 바뀌면 새 카드다(쓰던 답이 다른 질문에 남지 않게).
    const key = `g:${g.id}:${g.question}`;
    items.set(key, { kind: "goal", key, at: s.goalAsked[g.id]?.at ?? 0, workspaceId: g.workspaceId, chatId: g.chatId, goal: g });
  }
  return [...items.values()].sort((a, b) => a.at - b.at);
}
