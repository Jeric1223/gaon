import { useEffect } from "react";
import { ExternalLink, RotateCw } from "lucide-react";
import type { IssueCard } from "../../../shared/protocol";
import { Button } from "./ui/button";
import { issueColumns } from "../issueBoard";
import { useStore } from "../store";

/**
 * GitHub 이슈 칸반(gh issue list, 읽기만). 카드를 누르면 채팅 입력창에 "/goal #번호"를 넣는다 — 보내면 이슈를 읽어 고쳐 볼 수 있는 목표 상자가 뜬다.
 * 제목·라벨은 남이 쓴 글이라 글자로만 보인다.
 */
export function IssueBoard({ workspaceId }: { workspaceId: string }) {
  const issues = useStore((s) => s.gitIssues[workspaceId]);
  const loadIssues = useStore((s) => s.loadIssues);
  useEffect(() => loadIssues(), [workspaceId, loadIssues]);
  const cols = issues ? issueColumns(issues) : null;
  return (
    <div className="issue-board">
      <div className="issue-board-head">
        <strong>이슈</strong>
        <small>카드를 누르면 채팅 입력창에 /goal #번호가 들어갑니다</small>
        <Button variant="ghost" size="icon-sm" tooltip="다시 읽기" aria-label="이슈 다시 읽기" onClick={loadIssues}><RotateCw size={14} /></Button>
      </div>
      {issues === undefined ? (
        <p className="issue-board-state">이슈 읽는 중…</p>
      ) : !cols ? (
        <p className="issue-board-state">이슈를 읽지 못했습니다. gh 설치·로그인과 GitHub 저장소인지 확인하세요.</p>
      ) : (
        <div className="issue-cols">
          <Column title="할 일" items={cols.todo} />
          <Column title="진행 중" items={cols.doing} />
          <Column title="닫힘" items={cols.done} />
        </div>
      )}
    </div>
  );
}

function Column({ title, items }: { title: string; items: IssueCard[] }) {
  return (
    <section className="issue-col" aria-label={title}>
      <h3>{title} <span>{items.length}</span></h3>
      {items.length === 0 && <p className="issue-empty">없음</p>}
      {items.map((i) => (
        <article key={i.number} className="issue-card" data-state={i.state}>
          <button data-slot="issue-goal" className="issue-card-main" title={`/goal #${i.number}를 채팅 입력창에 넣기`} onClick={() => useStore.getState().quoteToChat(`/goal #${i.number}`)}>
            <span className="issue-num">#{i.number}</span>
            <span className="issue-title">{i.title}</span>
            {(i.labels.length > 0 || i.assignees.length > 0) && (
              <span className="issue-meta">
                {i.labels.map((l) => <span key={l} className="issue-label">{l}</span>)}
                {i.assignees.map((a) => <span key={a} className="issue-assignee">@{a}</span>)}
              </span>
            )}
          </button>
          <span className="issue-actions">
            <a href={i.url} target="_blank" rel="noreferrer" aria-label={`#${i.number} GitHub에서 열기`} title="GitHub에서 열기"><ExternalLink size={12} /></a>
          </span>
        </article>
      ))}
    </section>
  );
}
