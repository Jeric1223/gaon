import { chatKey, useStore, type State } from "./store";

export interface WorktreeTarget {
  workspaceId: string;
  /** 워크스페이스 폴더 이름. */
  folder: string;
  name: string;
  branch?: string;
  dirty: boolean;
  label?: string;
  untrusted?: true;
  /** 이 worktree에서 열린 채팅. 없으면 고를 때 새로 연다. */
  chatId?: string;
}

/** ⇧⌘O 목록: 지금 워크스페이스 먼저, 그 안에서는 채팅이 열린 worktree 먼저. */
export function worktreeTargets(s: Pick<State, "workspaces" | "activeWorkspace" | "chats" | "worktrees">): WorktreeTarget[] {
  const folders = s.workspaces.filter((w) => !w.chat);
  const ordered = [...folders.filter((w) => w.id === s.activeWorkspace), ...folders.filter((w) => w.id !== s.activeWorkspace)];
  return ordered.flatMap((w) => {
    const folder = w.dir.slice(w.dir.lastIndexOf("/") + 1);
    const open = new Map<string, string>();
    for (const id of w.chats) {
      const name = s.chats[chatKey(w.id, id)]?.worktree?.name;
      if (name && !open.has(name)) open.set(name, id);
    }
    const list = s.worktrees[w.id]?.list ?? [];
    const known = new Set(list.map((x) => x.name));
    const targets: WorktreeTarget[] = [
      ...list.map((x) => ({ workspaceId: w.id, folder, name: x.name, branch: x.branch, dirty: x.dirty, ...(x.label ? { label: x.label } : {}), ...(x.untrusted ? { untrusted: x.untrusted } : {}), ...(open.has(x.name) ? { chatId: open.get(x.name)! } : {}) })),
      ...[...open].filter(([name]) => !known.has(name)).map(([name, chatId]) => ({ workspaceId: w.id, folder, name, branch: s.chats[chatKey(w.id, chatId)]?.worktree?.branch, dirty: false, chatId })),
    ];
    return [...targets.filter((t) => t.chatId), ...targets.filter((t) => !t.chatId)];
  });
}

/** 그 worktree로 간다: 열린 채팅이 있으면 그 채팅, 없으면 그 worktree에서 새 채팅. */
export function jumpToWorktree(t: WorktreeTarget): void {
  const s = useStore.getState();
  s.selectWorkspace(t.workspaceId);
  if (t.chatId) s.selectChat(t.chatId);
  else useStore.getState().newChat({ worktree: t.name, ...(t.untrusted ? { untrusted: true } : {}) });
}
