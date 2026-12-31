// 작업 보드: 모든 프로젝트의 목표·분업과 응답 중인 채팅. 상태는 실제로 도는 일에서 나오고, 끌어서 바꾸지 않는다.
import { useEffect, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import { goalMoving } from "../../../shared/goalNotice";
import type { BoardCard } from "../../../shared/protocol";
import { arrange, COLUMNS } from "../board";
import { ChiefCompareDialog, SquadCompareDialog } from "../components/SquadCompareDialog";
import { Button } from "../components/ui/button";
import { duration } from "../runlog";
import { chatKey, useStore } from "../store";

const POLL = 2000;
const CI = { pass: "CI 통과", fail: "CI 실패", pending: "CI 진행 중" };

/** 목표 없이 응답 중인 채팅. 창이 이미 아는 것이라 서버에 묻지 않는다. */
function useChatCards(cards: BoardCard[]): BoardCard[] {
  const workspaces = useStore((s) => s.workspaces);
  const chats = useStore((s) => s.chats);
  const goals = useStore((s) => s.goals);
  return workspaces.flatMap((w) =>
    w.chats.flatMap((chatId) => {
      const key = chatKey(w.id, chatId);
      const c = chats[key];
      if (!c?.streaming || goalMoving(goals[key]) || cards.some((x) => x.column === "running" && x.workspaceId === w.id && x.chatId === chatId)) return [];
      const since = [...c.messages].reverse().find((m) => m.role === "user")?.at ?? Date.now();
      return [{ id: `chat:${key}`, column: "running" as const, workspaceId: w.id, chatId, project: w.chat ? "일반 채팅" : (w.dir.split("/").pop() ?? w.dir), title: c.title ?? "채팅", doing: "응답 중", costUsd: c.cost ?? 0, createdAt: since, updatedAt: since }];
    }),
  );
}

export function Board() {
  const board = useStore((s) => s.board);
  const connected = useStore((s) => s.connected);
  const goals = useStore((s) => s.goals);
  const squads = useStore((s) => s.squads);
  const workspaces = useStore((s) => s.workspaces);
  const chief = useStore((s) => s.chief);
  const { readBoard, showBoard, openCard, ensureWorkspace } = useStore.getState();
  // 열려 있는 동안만 읽는다(PR 조회도 이때만 돈다). 목표가 바뀌거나 다시 붙으면 바로 다시 읽는다.
  useEffect(() => {
    if (!connected) return;
    readBoard();
    const timer = setInterval(readBoard, POLL);
    return () => clearInterval(timer);
  }, [connected, goals, squads, readBoard]);

  const [project, setProject] = useState("");
  const [review, setReview] = useState<BoardCard>();
  const chatCards = useChatCards(board ?? []);
  const cards = [...(board ?? []), ...chatCards];
  const columns = arrange(cards, project);
  const projects = [...new Map(cards.map((c) => [c.workspaceId, c.project]))];

  const open = (c: BoardCard) => {
    if (!c.review) return openCard(c);
    if (c.review.kind === "squad") ensureWorkspace(c.workspaceId);
    setReview(c);
  };

  const card = (c: BoardCard) => {
    const ended = c.column === "done" || c.column === "review";
    return (
      <li key={c.id} className="board-card" data-card={c.id}>
        <button type="button" className="board-open" disabled={c.missing} onClick={() => open(c)}>
          <b>{c.title}</b>
          <span>{c.project}</span>
          {c.doing && <span className="board-doing">{c.doing}</span>}
          <span>
            {c.costUnknown && !c.costUsd ? "비용 모름" : `$${c.costUsd.toFixed(2)}`} · {duration(Math.max(0, (ended ? c.updatedAt : Date.now()) - c.createdAt))}
          </span>
        </button>
        {c.missing && <p className="board-missing">폴더가 없어 열 수 없습니다</p>}
        {c.pr && (
          <a className={`board-pr ${c.pr.ci ?? ""}`} href={c.pr.url} target="_blank" rel="noreferrer noopener">
            PR #{c.pr.number}
            {c.pr.ci && ` · ${CI[c.pr.ci]}`}
            <ExternalLink size={12} aria-hidden />
          </a>
        )}
        {c.review && !c.missing && (
          <Button size="sm" variant="ghost" onClick={() => openCard(c)}>채팅 열기</Button>
        )}
      </li>
    );
  };

  const squadTask = (c: BoardCard) => {
    if (c.review?.kind !== "squad") return undefined;
    const { squadId, task } = c.review;
    // 합친 뒤에는 목록의 새 기록을 본다.
    return squads[c.workspaceId]?.find((s) => s.id === squadId)?.tasks.find((t) => t.id === task.id) ?? task;
  };

  return (
    <section className="board-screen" aria-label="작업 보드">
      <header className="board-head">
        <b>작업 보드</b>
        <select aria-label="프로젝트" value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">모든 프로젝트</option>
          {projects.map(([id, name]) => (
            <option key={id} value={id}>{name}</option>
          ))}
        </select>
        <span className="spacer" />
        <Button size="icon-sm" variant="ghost" aria-label="작업 보드 닫기" onClick={() => showBoard(false)}>
          <X />
        </Button>
      </header>
      {!board && <p role="status" className="board-loading">{connected ? "불러오는 중…" : "서버에 연결 중…"}</p>}
      <div className="board-columns">
        {COLUMNS.map(([id, label]) => (
          <section key={id} data-column={id} aria-label={label}>
            <h2>
              {label} <small>{columns[id].length}</small>
            </h2>
            <ul>{columns[id].map(card)}</ul>
          </section>
        ))}
      </div>
      {review?.review?.kind === "chief" && (
        <ChiefCompareDialog goalId={review.goalId!} target={review.review.target} status="done" merged={chief?.compares?.[review.goalId!]?.merged} onClose={() => setReview(undefined)} />
      )}
      {review?.review?.kind === "squad" && workspaces.some((w) => w.id === review.workspaceId) && (
        <SquadCompareDialog squadId={review.review.squadId} task={squadTask(review)!} status="완료" onClose={() => setReview(undefined)} />
      )}
    </section>
  );
}
