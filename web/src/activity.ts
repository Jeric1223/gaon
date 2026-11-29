import type { ChatMessage } from "./store";
import { toolLabel } from "./tools";

/** 응답 중인 채팅 맨 아래에 띄울 한 줄. 권한·질문 카드가 떠 있으면 카드가 대신 말하므로 null. */
export function activityLabel(messages: ChatMessage[], pendingPermissions: number): string | null {
  if (pendingPermissions > 0) return null;
  const last = messages.at(-1);
  return last?.role === "tool" && last.status === "running" ? `작업 중… · ${toolLabel(last.text)}` : "생각 중…";
}

export function elapsedLabel(ms: number): string {
  const sec = Math.floor(ms / 1000);
  return sec < 60 ? `${sec}초` : `${Math.floor(sec / 60)}분 ${sec % 60}초`;
}
