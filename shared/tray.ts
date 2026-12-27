/** 메뉴 막대에 보여 줄 채팅 하나. waiting: 승인·답·재개가 필요함, working: 응답 중이거나 목표가 돎, unread: 안 읽은 새 답. */
export interface TrayItem {
  kind: "waiting" | "working" | "unread";
  workspaceId: string;
  chatId: string;
  /** "폴더 · 채팅 이름" */
  title: string;
  /** "목표 3/30" 같은 짧은 설명. */
  detail?: string;
}
/** 한 번에 보내는 최대 개수. 급한 것부터 담는다. */
export const TRAY_MAX = 200;
