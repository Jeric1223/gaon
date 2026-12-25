// 되돌리기 버튼을 끄는 이유. 서버도 같은 조건을 거절한다(server/connection.ts). 여기서는 미리 알려 준다.
import { chatKey, type State } from "./store";

/** 이 채팅 전체에 걸리는 이유. 없으면 null(메시지마다의 조건은 Rewind.tsx). */
export function rewindBlock(s: State, workspaceId: string, chatId: string): string | null {
  const w = s.workspaces.find((x) => x.id === workspaceId);
  const c = s.chats[chatKey(workspaceId, chatId)];
  if (!w || !c) return "채팅이 열려 있지 않습니다";
  if (w.chat) return "파일을 고치지 않는 채팅이라 되돌릴 것이 없습니다";
  if ((c.harness ?? s.harness) !== "claude") return "파일 되돌리기는 Claude 채팅에서만 됩니다";
  if (c.term) return "터미널로 보는 중에는 되돌릴 수 없습니다";
  if (c.streaming) return "응답이 끝난 뒤에 되돌릴 수 있습니다";
  if (!c.ready) return "채팅을 여는 중입니다";
  // 같은 폴더 = 같은 워크스페이스의 같은 worktree(또는 둘 다 worktree 없음).
  const busy = w.chats.some((id) => {
    const other = id === chatId ? undefined : s.chats[chatKey(workspaceId, id)];
    return !!other?.streaming && other.worktree?.name === c.worktree?.name;
  });
  return busy ? "같은 폴더의 다른 채팅이 응답 중입니다" : null;
}
