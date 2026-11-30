import { chatKey, chatStatus, type ChatState, type ChatStatus, type State, type WorkspaceView } from "./store";

export interface ChatRow {
  id: string;
  title: string;
  status: ChatStatus;
  model?: string;
}

/** 사이드바의 한 묶음. worktree가 없으면 폴더 자체(기본), 있으면 가온이 만든 git worktree 하나. */
export interface ChatGroup {
  worktree?: string;
  branch?: string;
  chats: ChatRow[];
}

const TITLE_MAX = 40;

/** 첫 사용자 메시지의 첫 줄을 제목으로 쓴다. 아직 말한 게 없으면 '새 채팅'. */
export function chatTitle(c: ChatState | undefined): string {
  const first = c?.messages.find((m) => m.role === "user")?.text.split("\n").map((l) => l.trim()).find(Boolean);
  if (!first) return "새 채팅";
  return first.length > TITLE_MAX ? `${first.slice(0, TITLE_MAX)}…` : first;
}

/** 워크스페이스의 채팅을 worktree별로 묶는다. 기본 그룹이 항상 먼저, 나머지는 처음 나온 순서. */
export function chatGroups(s: State, w: WorkspaceView): ChatGroup[] {
  const groups = new Map<string, ChatGroup>([["", { chats: [] }]]);
  for (const id of w.chats) {
    const c = s.chats[chatKey(w.id, id)];
    const name = c?.worktree?.name ?? "";
    let g = groups.get(name);
    if (!g) groups.set(name, (g = { worktree: name, chats: [] }));
    if (c?.worktree?.branch) g.branch = c.worktree.branch;
    g.chats.push({ id, title: chatTitle(c), status: chatStatus(c), ...(c?.settings.model ? { model: c.settings.model } : {}) });
  }
  return [...groups.values()];
}
