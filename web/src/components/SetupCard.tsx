import { Button } from "@/components/ui/button";
import type { ChatState } from "../store";

/** worktree 채팅을 열기 전 준비의 진행, 실패하면 출력과 다시 시도. */
export function SetupCard({ setup, onRetry }: { setup: NonNullable<ChatState["setup"]>; onRetry(): void }) {
  const failed = setup.state === "failed";
  return (
    <div className={failed ? "notice failed setup-card" : "notice setup-card"} role={failed ? "alert" : "status"} aria-label="worktree 준비 상태">
      <b>{failed ? "worktree 준비 실패" : setup.state === "running" ? "worktree 준비 중" : "worktree 준비 안 함"}</b>
      {setup.message && <p>{setup.message}</p>}
      {setup.output && <pre>{setup.output}</pre>}
      {failed && <Button size="sm" variant="outline" className="notice-action" onClick={onRetry}>다시 시도</Button>}
    </div>
  );
}
