import { goalLabel } from "./chatGroups";
import type { PaneLayout } from "./panes/model";
import { chatKey, fileRootKey, type State } from "./store";
import type { TermStatus } from "./terminal/activity";

/** 그 worktree에 열린 탭: 채팅(터미널로 보는 것 포함)과 파일. */
export function worktreeTabs(s: State, layout: PaneLayout | undefined, workspaceId: string, name: string) {
  const chats = (s.workspaces.find((w) => w.id === workspaceId)?.chats ?? []).filter((id) => s.chats[chatKey(workspaceId, id)]?.worktree?.name === name);
  const terms = chats.flatMap((id) => s.chats[chatKey(workspaceId, id)]?.term?.id ?? []);
  const files = Object.entries(layout?.panes ?? {}).flatMap(([paneId, p]) => p.tabs.flatMap((tab) => (tab.kind === "file" && tab.worktree === name ? [{ paneId, tab }] : [])));
  return { chats, terms, files };
}

/** 화면에서 미리 알 수 있는, 지우지 않는 이유. 최종 확인은 서버가 한다. */
export function worktreeBlock(s: State, activity: Record<string, TermStatus>, workspaceId: string, name: string): string | undefined {
  if (s.worktrees[workspaceId]?.list.find((w) => w.name === name)?.dirty) return "커밋하지 않은 변경이 있어 지울 수 없습니다. 커밋하거나 되돌린 뒤 지워 주세요.";
  const { chats, terms } = worktreeTabs(s, undefined, workspaceId, name);
  if (chats.some((id) => s.chats[chatKey(workspaceId, id)]?.streaming) || terms.some((id) => activity[id] === "working")) return "응답 중이라 지울 수 없습니다. 끝난 뒤에 지워 주세요.";
  if (chats.some((id) => goalLabel(s.goals[chatKey(workspaceId, id)]))) return "끝나지 않은 목표가 있어 지울 수 없습니다. 목표를 중단한 뒤 지워 주세요.";
  if (Object.keys(s.drafts[fileRootKey(workspaceId, name)] ?? {}).length) return "저장하지 않은 파일이 있어 지울 수 없습니다. 저장하거나 되돌린 뒤 지워 주세요.";
  return undefined;
}
