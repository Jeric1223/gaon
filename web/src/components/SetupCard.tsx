import { Button } from "@/components/ui/button";
import type { ChatState } from "../store";

/** worktree 채팅을 열기 전 준비의 진행, 실패하면 출력과 다시 시도. */
export function SetupCard({ setup, onRetry, onAnswer }: { setup: NonNullable<ChatState["setup"]>; onRetry(): void; onAnswer(id: string, allow: boolean): void }) {
  const { ask } = setup;
  if (ask)
    return (
      <div className="notice setup-card" role="alert" aria-label="worktree 준비 상태">
        <b>이 가지에서 준비를 실행할까요?</b>
        <p>직접 고른 가지 {ask.branch} (커밋 {ask.commit.slice(0, 10)})는 남의 코드일 수 있습니다. 설치 명령은 그 가지의 스크립트를 실행할 수 있습니다.</p>
        {setup.message && <p>{setup.message}</p>}
        {ask.command && (
          <>
            <p>실행할 명령</p>
            <pre aria-label="실행할 명령">{ask.command}</pre>
          </>
        )}
        {ask.files.length > 0 && (
          <>
            <p>복사할 파일</p>
            <pre aria-label="복사할 파일 목록">{ask.files.join("\n")}</pre>
          </>
        )}
        <div className="row">
          <Button size="sm" variant="outline" className="notice-action" onClick={() => onAnswer(ask.id, true)}>실행하고 열기</Button>
          <Button size="sm" variant="ghost" className="notice-action" onClick={() => onAnswer(ask.id, false)}>실행하지 않고 열기</Button>
        </div>
      </div>
    );
  const failed = setup.state === "failed";
  return (
    <div className={failed ? "notice failed setup-card" : "notice setup-card"} role={failed ? "alert" : "status"} aria-label="worktree 준비 상태">
      <b>{failed ? "worktree 준비 실패" : setup.state === "running" ? "worktree 준비 중" : "worktree 준비 안 함"}</b>
      {setup.message && <p>{setup.message}</p>}
      {setup.output && <pre className="setup-output">{setup.output}</pre>}
      {failed && <Button size="sm" variant="outline" className="notice-action" onClick={onRetry}>다시 시도</Button>}
    </div>
  );
}
