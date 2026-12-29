import { useState } from "react";
import { ChevronDown, CircleCheck, CircleHelp, CircleX, MessageSquareReply, Pause, Play, Plus, Send, ShieldCheck, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GoalHistory } from "./GoalHistory";
import { GOAL_STATUS } from "./goalStatus";
import type { Goal, Squad } from "../../../shared/protocol";
import { squadCosts } from "../squad";
import { goalFinished, useDismissed } from "../dismissed";

/** 판단 일지의 action(서버 runner.ts)을 화면의 말과 아이콘으로. */
import { answerRule, ruleTarget } from "../rules";

/** 서버(rules.ts)의 상한과 같다. */
const MAX_RULE_TEXT = 1000;
const ACTIONS: Record<string, { label: string; icon: typeof Send }> = {
  instruct: { label: "지시", icon: Send },
  done: { label: "완료 판단", icon: CircleCheck },
  ask_user: { label: "질문", icon: CircleHelp },
  answer: { label: "대신 답함", icon: MessageSquareReply },
  permit: { label: "권한 판단", icon: ShieldCheck },
  verify: { label: "완료 검사", icon: CircleCheck },
  add: { label: "목표 추가", icon: Plus },
  rule: { label: "규칙", icon: ShieldCheck },
};

export const when = (at: number) => new Date(at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** 접어 둔 상태에서도 보이는 "지금 무슨 일인지" 한 줄. */
function nowLine(goal: Goal): string | undefined {
  const last = (action: string) => [...goal.log].reverse().find((l) => l.action === action)?.note;
  if (goal.status === "deciding") return "비서가 다음 할 일을 정하고 있습니다";
  if (goal.status === "running") return last("instruct") ?? "작업 채팅이 일하고 있습니다";
  if (goal.status === "paused" || goal.status === "failed") return goal.pauseReason;
  if (goal.status === "done") return last("done");
  return undefined;
}

interface Props {
  goal: Goal;
  history?: Goal[];
  onAction(goalId: string, action: "pause" | "resume" | "stop"): void;
  onReply(goalId: string, text: string, rule?: string): void;
  onRule(goalId: string, offerId: string, accept: boolean): void;
  onAdd(goalId: string, text: string): void;
  /** 이 목표가 하위 작업인 분업. 하위 작업별 비용과 합계를 보여 준다. */
  squad?: Squad;
}

/** 채팅 위의 목표 카드: 상태·목표·지금 하는 일, 펼치면 진행 타임라인과 목표 전문. */
export function GoalBar({ goal, history = [], onAction, onReply, onRule, onAdd, squad }: Props) {
  // 믿지 않는 worktree의 답은 규칙으로 저장하지 않는다(서버도 거절한다).
  const learn = !goal.untrusted;
  const [keep, setKeep] = useState(false);
  /** 고친 규칙 글. 고치기 전에는 질문과 답을 따라간다. */
  const [ruleText, setRuleText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const closed = useDismissed((s) => goal.id in s.goals);
  const [answer, setAnswer] = useState("");
  const [adding, setAdding] = useState(false);
  const [more, setMore] = useState("");
  const finished = goalFinished(goal);
  if (closed && finished) return null;
  const now = nowLine(goal);
  const added = goal.added ?? [];
  return (
    <div className={`goal-bar goal-card ${goal.status}`} aria-label="목표">
      <div className="goal-head">
        <span className={`goal-badge ${goal.status}`}>{GOAL_STATUS[goal.status]}</span>
        <button type="button" className="goal-text" aria-expanded={open} title={goal.text} onClick={() => setOpen(!open)}>
          {goal.text}
        </button>
        {!finished && (
          <Button variant="ghost" size="icon-xs" aria-label="목표에 추가" aria-expanded={adding} tooltip="목표에 추가(멈추지 않고 다음 판단부터 반영합니다)" onClick={() => setAdding(!adding)}><Plus /></Button>
        )}
        {goal.status === "paused" && goal.resumeAt !== undefined && (
          <Button variant="ghost" size="icon-xs" aria-label="자동 재개 취소" tooltip="자동 재개 취소(멈춘 채 둡니다)" onClick={() => onAction(goal.id, "pause")}><Pause /></Button>
        )}
        {goal.status === "paused" ? (
          <Button variant="ghost" size="icon-xs" aria-label="재개" tooltip="재개" onClick={() => onAction(goal.id, "resume")}><Play /></Button>
        ) : !finished ? (
          <Button variant="ghost" size="icon-xs" aria-label="일시정지" tooltip="일시정지(지금 턴은 마저 끝냅니다)" onClick={() => onAction(goal.id, "pause")}><Pause /></Button>
        ) : null}
        {finished ? (
          <Button variant="ghost" size="icon-xs" aria-label="닫기" onClick={() => useDismissed.getState().closeGoal(goal)}><X /></Button>
        ) : (
          <Button variant="ghost" size="icon-xs" aria-label="중단" tooltip="중단(지금 턴도 멈춥니다)" onClick={() => onAction(goal.id, "stop")}><Square /></Button>
        )}
        <Button variant="ghost" size="icon-xs" className="goal-toggle" aria-label="진행 상황" aria-expanded={open} tooltip={open ? "접기" : "진행 상황 보기"} onClick={() => setOpen(!open)}><ChevronDown /></Button>
      </div>
      {now && <p className="goal-now" title={now}>{now}</p>}
      <div className="goal-meta">
        <span>지시 {goal.step}/{goal.maxSteps}</span>
        <span>${goal.costUsd.toFixed(2)}{goal.maxUsd !== undefined && ` / $${goal.maxUsd}`}{goal.costUnknown && " + 비용을 알 수 없음"}</span>
        {added.length > 0 && <span>추가 {added.length}건</span>}
        {goal.status === "scheduled" && goal.startAt !== undefined && (
          <span>{when(goal.startAt)} 시작{goal.repeat && " · 매일"}</span>
        )}
        {goal.status === "paused" && goal.resumeAt !== undefined && <span>{when(goal.resumeAt)} 자동 재개</span>}
      </div>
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
      {(open || adding) && added.length > 0 && (
        <ul className="goal-added" aria-label="추가한 목표">
          {added.map((a, i) => (
            <li key={i}><Plus aria-hidden />{a}</li>
          ))}
        </ul>
      )}
      {goal.ruleError && <p className="goal-rule-error" role="alert">{goal.ruleError}. 규칙 없이 사람에게 묻습니다.</p>}
      {goal.offers?.map((o) => (
        <div key={o.id} className="goal-offer" role="group" aria-label="규칙 제안">
          <p>같은 요청에 3번 연속 {o.allow ? "허용" : "거부"}했습니다. 이 프로젝트의 목표에서 늘 {o.allow ? "허용" : "거부"}할까요?</p>
          <code>{ruleTarget(o)}</code>
          <span>
            <Button size="xs" onClick={() => onRule(goal.id, o.id, true)}>늘 {o.allow ? "허용" : "거부"}</Button>
            <Button size="xs" variant="ghost" onClick={() => onRule(goal.id, o.id, false)}>아니요</Button>
          </span>
        </div>
      ))}
      {goal.status === "waiting-user" && (
        <div className="goal-ask">
          {goal.question ? (
            <>
              <p>{goal.question}</p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!answer.trim()) return;
                  const rule = learn && keep ? (ruleText ?? answerRule(goal.question!, answer.trim(), MAX_RULE_TEXT)).trim() : "";
                  onReply(goal.id, answer.trim(), rule || undefined);
                  setAnswer("");
                  setKeep(false);
                  setRuleText(null);
                }}
              >
                <input aria-label="비서 질문에 답하기" value={answer} onChange={(e) => setAnswer(e.target.value)} />
                <Button type="submit" size="xs" disabled={!answer.trim()}>답하기</Button>
              </form>
              {learn && (
                <label className="goal-keep">
                  <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> 다음에도 이렇게
                </label>
              )}
              {learn && keep && (
                <textarea aria-label="저장할 규칙" rows={3} maxLength={MAX_RULE_TEXT} value={ruleText ?? answerRule(goal.question, answer.trim(), MAX_RULE_TEXT)} onChange={(e) => setRuleText(e.target.value)} />
              )}
            </>
          ) : (
            <p>아래 권한 요청에 답하면 이어서 진행합니다.</p>
          )}
        </div>
      )}
      {open && (
        <div className="goal-detail">
          <section>
            <h3>진행 <small>최근 것부터</small></h3>
            {goal.log.length === 0 ? (
              <p className="goal-empty">비서가 첫 판단을 내리면 여기에 쌓입니다</p>
            ) : (
              <ol className="goal-timeline">
                {goal.log.map((l, i) => {
                  const { label, icon } = ACTIONS[l.action] ?? { label: l.action, icon: Send };
                  const failed = l.action === "verify" && l.note.endsWith(": 실패");
                  const Icon = failed ? CircleX : icon;
                  return (
                    <li key={i} className={failed ? "failed" : l.action}>
                      <Icon aria-hidden />
                      <div>
                        <span className="goal-step">{label}</span>
                        <time>{new Date(l.at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}</time>
                        <p>{l.note}</p>
                      </div>
                    </li>
                  );
                }).reverse()}
              </ol>
            )}
          </section>
          <section>
            <h3>목표</h3>
            <p>{goal.text}</p>
            {goal.verify && <p className="goal-verify">완료 검사 <code>{goal.verify}</code></p>}
          </section>
          <GoalHistory workspaceId={goal.workspaceId} goals={history} />
        </div>
      )}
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
