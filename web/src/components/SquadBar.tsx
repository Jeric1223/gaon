import { useEffect, useState, type ReactNode } from "react";
import { Pause, Play, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Goal, Squad, SquadOptions, SquadTask } from "../../../shared/protocol";
import { squadCosts } from "../squad";
import { squadFinished, useDismissed } from "../dismissed";
import { budgetBlock } from "../budget";
import { forget, keep, peek } from "../kept";
import { BudgetNote, useLeftUsd } from "./BudgetNote";
import { SquadCompareDialog } from "./SquadCompareDialog";
import { when } from "./GoalBar";

export const SQUAD_STATUS: Record<Squad["status"], string> = {
  planning: "나누는 중",
  "awaiting-approval": "승인 대기",
  running: "분업 중",
  judging: "종합 판단 중",
  paused: "일시정지",
  done: "완료",
  partial: "일부 완료",
  stopped: "중단됨",
  failed: "실패",
};

const TASK_STATUS: Record<SquadTask["status"], string> = {
  queued: "대기",
  running: "작업 중",
  paused: "일시정지",
  done: "완료",
  failed: "실패",
  stopped: "중단됨",
};

interface Props {
  squad: Squad;
  /** 이 워크스페이스의 목표들(하위 작업 비용을 읽는다). */
  goals: Goal[];
  onApprove(squadId: string, tasks: { name: string; text: string }[], options: SquadOptions & { maxUsd?: number | null }): void;
  onAction(squadId: string, action: "pause" | "resume" | "stop"): void;
}

function Budget({ cap, used, onLower, onLeave, children }: { cap: number | undefined; used: number; onLower(n: number): void; onLeave(): void; children(note: ReactNode, blocked: boolean): ReactNode }) {
  const left = useLeftUsd();
  const block = budgetBlock(left, cap, used);
  return children(<BudgetNote left={left} block={block} onLower={onLower} onLeave={onLeave} />, !!block);
}

/** 분업 띠: 하위 작업 목록 승인, 진행 상황, 하위 작업별 비용과 합계, 종합 판단. */
const pausedWhy = (g: Goal | undefined) => g && `${g.pauseReason ?? ""}${g.resumeAt === undefined ? "" : ` · ${when(g.resumeAt)} 자동 재개`}`;

export function SquadBar({ squad, goals, onApprove, onAction }: Props) {
  const [was] = useState(() => peek<{ draft: { name: string; text: string }[]; autonomy: Goal["autonomy"]; verify: string; maxUsd: string }>(`squad:${squad.id}`));
  useEffect(() => forget(`squad:${squad.id}`), [squad.id]);
  const [draft, setDraft] = useState(() => was?.draft ?? squad.tasks.map(({ name, text }) => ({ name, text })));
  const [maxUsd, setMaxUsd] = useState(was?.maxUsd ?? (squad.maxUsd === undefined ? "" : String(squad.maxUsd)));
  const finished = squadFinished(squad);
  const [autonomy, setAutonomy] = useState<Goal["autonomy"]>(was?.autonomy ?? "ask-user");
  const [verify, setVerify] = useState(was?.verify ?? "");
  const [comparing, setComparing] = useState<string | null>(null);
  const task = squad.tasks.find((t) => t.id === comparing);
  const costs = squadCosts(squad, goals);
  const approving = squad.status === "awaiting-approval";
  return (
    <div className="goal-bar squad-bar" aria-label="분업">
      <div className="goal-head">
        <span className={`goal-badge ${squad.status}`}>{SQUAD_STATUS[squad.status]}</span>
        <span className="goal-text" title={squad.text}>{squad.text}</span>
        <span className="goal-num">합계 ${costs.total.toFixed(2)}{squad.maxUsd !== undefined && ` / $${squad.maxUsd}`}</span>
        {(squad.resumeAt !== undefined || squad.tasks.some((t) => t.status === "paused" && goals.find((g) => g.id === t.goalId)?.resumeAt !== undefined)) && (
          <Button variant="ghost" size="icon-xs" aria-label="분업 자동 재개 취소" tooltip="자동 재개 취소(분업을 일시정지합니다)" onClick={() => onAction(squad.id, "pause")}><Pause /></Button>
        )}
        {squad.status === "paused" || (squad.status === "running" && squad.tasks.some((t) => t.status === "paused")) ? (
          <Button variant="ghost" size="icon-xs" aria-label="분업 재개" tooltip="재개" onClick={() => onAction(squad.id, "resume")}><Play /></Button>
        ) : squad.status === "running" ? (
          <Button variant="ghost" size="icon-xs" aria-label="분업 일시정지" tooltip="일시정지(도는 턴은 마저 끝냅니다)" onClick={() => onAction(squad.id, "pause")}><Pause /></Button>
        ) : null}
        {finished ? (
          <Button variant="ghost" size="icon-xs" aria-label="분업 닫기" onClick={() => useDismissed.getState().closeSquad(squad)}><X /></Button>
        ) : (
          <Button variant="ghost" size="icon-xs" aria-label="분업 중단" tooltip="중단(도는 하위 작업도 멈춥니다)" onClick={() => onAction(squad.id, "stop")}><Square /></Button>
        )}
      </div>
      {squad.status === "planning" && <span className="goal-num">하위 작업으로 나누는 중…</span>}
      {squad.pauseReason && (squad.status === "paused" || squad.status === "failed") && <span className="goal-num">{squad.pauseReason}{squad.resumeAt !== undefined && ` · ${when(squad.resumeAt)} 자동 재개`}</span>}
      {approving ? (
        <Budget cap={Number(maxUsd) > 0 ? Number(maxUsd) : undefined} used={squad.costUsd} onLower={(n) => setMaxUsd(String(n))} onLeave={() => keep(`squad:${squad.id}`, { draft, autonomy, verify, maxUsd })}>
          {(note, blocked) => (
            <div className="squad-approve">
              <p>하위 작업을 확인하고 고친 뒤 시작하세요. 각자 다른 worktree(가지 gaon/이름)에서 동시에 최대 3개씩 돕니다.</p>
              <ol>
                {draft.map((t, i) => (
                  <li key={i}>
                    <input aria-label={`${i + 1}번 이름`} value={t.name} onChange={(e) => setDraft((d) => d.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                    <textarea aria-label={`${i + 1}번 내용`} rows={2} value={t.text} onChange={(e) => setDraft((d) => d.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                    <Button variant="ghost" size="icon-xs" aria-label={`${t.name} 빼기`} onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}><X /></Button>
                  </li>
                ))}
              </ol>
              <fieldset>
                <label>
                  <input type="radio" name={`autonomy-${squad.id}`} checked={autonomy === "ask-user"} onChange={() => setAutonomy("ask-user")} /> 질문은 비서가 답하고, 권한은 내가 승인
                </label>
                <label>
                  <input type="radio" name={`autonomy-${squad.id}`} checked={autonomy === "auto"} onChange={() => setAutonomy("auto")} /> 권한까지 비서에게 맡기기
                </label>
                {autonomy === "auto" && <span className="warn">모든 하위 작업의 권한을 비서가 대신 승인합니다. 명령 실행·파일 수정이 확인 없이 진행됩니다.</span>}
              </fieldset>
              <label>
                완료 검사 명령 <input type="text" aria-label="완료 검사 명령" placeholder="예: bun test (비우면 비서 판단만)" value={verify} maxLength={4000} onChange={(e) => setVerify(e.target.value)} />
              </label>
              <label>
                전체 비용 상한($) <input type="number" min={0} step="0.5" placeholder="없음" aria-label="전체 비용 상한" value={maxUsd} onChange={(e) => setMaxUsd(e.target.value)} />
              </label>
              {note}
              <div className="row">
                <Button size="xs" disabled={!draft.length || blocked} onClick={() => onApprove(squad.id, draft, { autonomy, verify: verify.trim() || undefined, maxUsd: Number(maxUsd) || null })}>{draft.length}개 시작</Button>
                <span className="warn">시작하면 하위 작업마다 작업 채팅과 비서가 돌아 비용이 듭니다.</span>
              </div>
            </div>
          )}
        </Budget>
      ) : (
        squad.tasks.length > 0 && (
          <ul className="squad-tasks">
            {squad.tasks.map((t) => (
              <li key={t.id}>
                <span className={`goal-badge ${t.status}`}>{TASK_STATUS[t.status]}</span>
                <span className="goal-text" title={t.text}>{t.name}</span>
                <span className="goal-num">${(costs.tasks[t.id] ?? 0).toFixed(2)}</span>
                {t.merged && <span className="goal-num">{t.merged.into}에 합침</span>}
                {finished && <Button variant="outline" size="xs" aria-label={`${t.name} 비교`} onClick={() => setComparing(t.id)}>비교</Button>}
                {t.error && <span className="warn">{t.error}</span>}
                {!t.error && t.status === "paused" && <span className="warn">{pausedWhy(goals.find((g) => g.id === t.goalId))}</span>}
              </li>
            ))}
          </ul>
        )
      )}
      {!approving && squad.tasks.length > 0 && (squad.verify || squad.autonomy === "auto") && (
        <span className="goal-num">
          {[squad.autonomy === "auto" && "권한까지 비서에게 맡김", squad.verify && `완료 검사: ${squad.verify}`].filter(Boolean).join(" · ")}
        </span>
      )}
      {squad.verdict && <p className="squad-verdict">{squad.verdict}</p>}
      {finished && task && <SquadCompareDialog squadId={squad.id} task={task} status={TASK_STATUS[task.status]} onClose={() => setComparing(null)} />}
    </div>
  );
}
