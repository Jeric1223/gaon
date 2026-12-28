import type { Goal } from "../../shared/protocol";
import { chatKey, chatStatus, type ChatState, type ChatStatus, type State, type WorkspaceView } from "./store";

export interface ChatRow {
  id: string;
  title: string;
  status: ChatStatus;
  model?: string;
  /** 끝나지 않은 목표의 짧은 상태. */
  goal?: string;
}

/** 사이드바의 한 묶음. worktree가 없으면 폴더 자체(기본), 있으면 가온이 만든 git worktree 하나. */
export interface ChatGroup {
  worktree?: string;
  branch?: string;
  /** 사용자가 붙인 worktree 이름. */
  label?: string;
  untrusted?: true;
  chats: ChatRow[];
}

const TITLE_MAX = 40;

/** 첫 사용자 메시지의 첫 줄을 제목으로 쓴다. 아직 말한 게 없으면 '새 채팅'. */
export function chatTitle(c: ChatState | undefined): string {
  if (c?.title) return c.title;
  const first = c?.messages.find((m) => m.role === "user")?.text.split("\n").map((l) => l.trim()).find(Boolean);
  if (!first) return "새 채팅";
  return first.length > TITLE_MAX ? `${first.slice(0, TITLE_MAX)}…` : first;
}

/** 끝나지 않은 목표의 짧은 상태. */
export function goalLabel(g: Goal | undefined): string | undefined {
  if (!g || g.status === "done" || g.status === "stopped" || g.status === "failed") return undefined;
  if (g.status === "scheduled") return "목표 예약";
  if (g.status === "waiting-user") return "목표 답 대기";
  if (g.status === "paused") return "목표 멈춤";
  return `목표 ${g.step}/${g.maxSteps}`;
}

/** 워크스페이스 카드의 작업 현황. 변경 파일이나 목표 비용이 없으면 그 항목은 뺀다. */
export function workspaceSummary(s: State, id: string): { changed?: string; cost?: string } {
  const git = s.git[id];
  const cost = (s.goalHistory[id] ?? []).reduce((n, g) => n + g.costUsd, 0);
  return {
    ...(git?.files.length ? { changed: `${git.files.length}${git.truncated ? "+" : ""}` } : {}),
    ...(cost > 0 ? { cost: `$${cost.toFixed(2)}` } : {}),
  };
}

/** 워크스페이스의 채팅을 worktree별로 묶는다. 기본 그룹이 항상 먼저, 나머지는 처음 나온 순서, 채팅이 없는 worktree는 맨 뒤. */
export function chatGroups(s: State, w: WorkspaceView): ChatGroup[] {
  const groups = new Map<string, ChatGroup>([["", { chats: [] }]]);
  for (const id of w.chats) {
    const c = s.chats[chatKey(w.id, id)];
    const goal = goalLabel(s.goals[chatKey(w.id, id)]);
    const name = c?.worktree?.name ?? "";
    let g = groups.get(name);
    if (!g) groups.set(name, (g = { worktree: name, chats: [] }));
    if (c?.worktree?.branch) g.branch = c.worktree.branch;
    g.chats.push({ id, title: chatTitle(c), status: chatStatus(c), ...(c?.settings.model ? { model: c.settings.model } : {}), ...(goal ? { goal } : {}) });
  }
  for (const t of s.worktrees[w.id]?.list ?? []) {
    let g = groups.get(t.name);
    if (!g) groups.set(t.name, (g = { worktree: t.name, chats: [] }));
    g.branch = t.branch || g.branch;
    if (t.label) g.label = t.label;
    if (t.untrusted) g.untrusted = true;
  }
  return [...groups.values()];
}
