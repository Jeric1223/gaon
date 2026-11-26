import type { ChatStatus } from "../store";

const LABEL: Record<ChatStatus, string> = { waiting: "승인 대기", working: "응답 중", unread: "완료(안 읽음)", done: "완료", idle: "" };

/** 채팅 상태 점(Orca의 탭 상태 점을 따름). 빈 채팅이면 그리지 않는다. */
export function StatusDot({ status }: { status: ChatStatus }) {
  if (status === "idle") return null;
  return <span className={`status-dot ${status}`} role="img" aria-label={LABEL[status]} title={LABEL[status]} />;
}
