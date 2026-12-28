import { useState } from "react";
import { Pause, Play, Plus, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GoalHistory } from "./GoalHistory";
import type { Goal, Squad } from "../../../shared/protocol";
import { squadCosts } from "../squad";

const STATUS: Record<Goal["status"], string> = {
  scheduled: "예약됨",
  running: "작업 중",
  deciding: "판단 중",
  "waiting-user": "답 대기",
  paused: "일시정지",
  done: "완료",
  stopped: "중단됨",
  failed: "실패",
};

interface Props {
  goal: Goal;
  history?: Goal[];
  onAction(goalId: string, action: "pause" | "resume" | "stop"): void;
  onReply(goalId: string, text: string): void;
  onAdd(goalId: string, text: string): void;
  /** 이 목표가 하위 작업인 분업. 하위 작업별 비용과 합계를 보여 준다. */
  squad?: Squad;
}

/** 채팅 위의 목표 띠: 한 줄 요약, 펼치면 비서의 판단 일지. */
export function GoalBar({ goal, history = [], onAction, onReply, onAdd, squad }: Props) {
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(false);
  const [answer, setAnswer] = useState("");
  const [adding, setAdding] = useState(false);
  const [more, setMore] = useState("");
  const finished = goal.status === "done" || goal.status === "stopped" || goal.status === "failed";
  if (closed && finished) return null;
  return (
    <div className="goal-bar" aria-label="목표">
      <div className="goal-head">
        <span className={`goal-badge ${goal.status}`}>{STATUS[goal.status]}</span>
        <button type="button" className="goal-text" aria-expanded={open} title={goal.text} onClick={() => setOpen(!open)}>
          {goal.text}
        </button>
        {goal.status === "scheduled" && goal.startAt !== undefined && (
          <span className="goal-num">{new Date(goal.startAt).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 시작{goal.repeat && " · 매일"}</span>
        )}
        <span className="goal-num">지시 {goal.step}/{goal.maxSteps}</span>
        <span className="goal-num">${goal.costUsd.toFixed(2)}{goal.maxUsd !== undefined && ` / $${goal.maxUsd}`}{goal.costUnknown && " + 비용을 알 수 없음"}</span>
        {!finished && (
          <Button variant="ghost" size="icon-xs" aria-label="목표에 추가" aria-expanded={adding} tooltip="목표에 추가(멈추지 않고 다음 판단부터 반영합니다)" onClick={() => setAdding(!adding)}><Plus /></Button>
        )}
        {goal.status === "paused" ? (
          <Button variant="ghost" size="icon-xs" aria-label="재개" tooltip="재개" onClick={() => onAction(goal.id, "resume")}><Play /></Button>
        ) : !finished ? (
          <Button variant="ghost" size="icon-xs" aria-label="일시정지" tooltip="일시정지(지금 턴은 마저 끝냅니다)" onClick={() => onAction(goal.id, "pause")}><Pause /></Button>
        ) : null}
        {finished ? (
          <Button variant="ghost" size="icon-xs" aria-label="닫기" onClick={() => setClosed(true)}><X /></Button>
        ) : (
          <Button variant="ghost" size="icon-xs" aria-label="중단" tooltip="중단(지금 턴도 멈춥니다)" onClick={() => onAction(goal.id, "stop")}><Square /></Button>
        )}
      </div>
      {goal.pauseReason && (goal.status === "paused" || goal.status === "failed") && <span className="goal-num">{goal.pauseReason}</span>}
      {squad && <SquadCost squad={squad} goals={history} />}
      {adding && !finished && (
        <form
          className="goal-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (!more.trim()) return;
            onAdd(goal.id, more.trim());
            setMore("");
          }}
        >
          <input autoFocus aria-label="목표에 추가할 일" placeholder="이것도 해 주세요" maxLength={2000} value={more} onChange={(e) => setMore(e.target.value)} />
          <Button type="submit" size="xs" disabled={!more.trim()}>추가</Button>
        </form>
      )}
      {!!goal.added?.length && (
        <ul className="goal-added" aria-label="추가한 목표">
          {goal.added.map((a, i) => (
            <li key={i} title={a}>+ {a}</li>
          ))}
        </ul>
      )}
      {goal.status === "waiting-user" && (
        <div className="goal-ask">
          {goal.question ? (
            <>
              <p>{goal.question}</p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!answer.trim()) return;
                  onReply(goal.id, answer.trim());
                  setAnswer("");
                }}
              >
                <input aria-label="비서 질문에 답하기" value={answer} onChange={(e) => setAnswer(e.target.value)} />
                <Button type="submit" size="xs" disabled={!answer.trim()}>답하기</Button>
              </form>
            </>
          ) : (
            <p>아래 권한 요청에 답하면 이어서 진행합니다.</p>
          )}
        </div>
      )}
      {open && goal.verify && <span className="goal-num">완료 검사: {goal.verify}</span>}
      {open && (
        <ol className="goal-log">
          {goal.log.length === 0 && <li>아직 판단 기록이 없습니다</li>}
          {goal.log.map((l, i) => (
            <li key={i}>{l.step} · {l.action} — {l.note}</li>
          ))}
        </ol>
      )}
      {open && <GoalHistory goals={history} />}
    </div>
  );
}

/** 분업의 하위 작업별 비용과 합계 한 줄. */
function SquadCost({ squad, goals }: { squad: Squad; goals: Goal[] }) {
  const costs = squadCosts(squad, goals);
  return (
    <span className="squad-cost" aria-label="분업 비용">
      분업 {squad.tasks.map((t) => `${t.name} $${(costs.tasks[t.id] ?? 0).toFixed(2)}`).join(" · ")} · 합계 ${costs.total.toFixed(2)}
    </span>
  );
}
