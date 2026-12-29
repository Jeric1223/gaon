import { useState } from "react";
import { Check, Circle, CircleHelp, LoaderCircle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "./ui/dialog";
import type { Goal } from "../../../shared/protocol";
import { stageCards, STAGE_STATE_LABEL, type StageState } from "../relayView";
import { EFFORT_LABEL } from "./SessionControls";

// 색만으로 구분하지 않게 상태마다 아이콘 모양과 글을 같이 보인다.
const ICON: Record<StageState, typeof Check> = { waiting: Circle, running: LoaderCircle, asking: CircleHelp, done: Check, failed: X };

/** 단계 카드를 순서대로 잇는다. 넓으면 대화 오른쪽에 세로로, 좁으면 목표 카드 아래 가로 한 줄로(CSS). */
export function RelayMap({ goal, models, viewing, onView }: {
  goal: Goal;
  models: { id: string; label: string }[];
  /** 보고 있는 회차(runs의 위치). */
  viewing?: number;
  onView(run: number): void;
}) {
  const [baton, setBaton] = useState<{ title: string; text: string } | null>(null);
  const cards = stageCards(goal);
  return (
    <div className="relay-anchor">
      <ol className="relay-map" aria-label="이어달리기 단계">
        {cards.map((c, i) => {
          const Icon = ICON[c.state];
          const last = c.runs.at(-1);
          const model = models.find((m) => m.id === c.stage.model)?.label ?? c.stage.model;
          return (
            <li key={i}>
              {i > 0 && (
                <div className="relay-link">
                  {last?.run.baton && (
                    <button type="button" className="relay-baton" aria-label={`${c.stage.name} 단계가 받은 바통`} onClick={() => setBaton({ title: `${c.stage.name} 단계가 받은 바통`, text: last.run.baton! })}>바통</button>
                  )}
                </div>
              )}
              <div className={`relay-card ${c.state}`} data-stage={c.stage.name} data-state={c.state}>
                <button type="button" className="relay-open" disabled={!last} aria-pressed={c.runs.some((r) => r.index === viewing)} onClick={() => last && onView(last.index)}>
                  <span className="relay-name">{c.stage.name}{last && last.run.round > 1 && <small> {last.run.round}회차</small>}</span>
                  <span className="relay-state"><Icon aria-hidden className={c.state === "running" ? "animate-spin" : undefined} />{STAGE_STATE_LABEL[c.state]}</span>
                  <span className="relay-model">{model}{c.stage.effort && ` · ${EFFORT_LABEL[c.stage.effort] ?? c.stage.effort}`}</span>
                  {c.line && <span className="relay-line" title={c.line}>{c.line}</span>}
                  <span className="relay-meta">지시 {c.steps} · ${c.costUsd.toFixed(2)}</span>
                </button>
                {/* 첫 단계가 받은 바통(되돌아온 경우)은 연결선이 없어 카드에 둔다. */}
                {i === 0 && last?.run.baton && (
                  <Button size="xs" variant="ghost" aria-label={`${c.stage.name} 단계가 받은 바통`} onClick={() => setBaton({ title: `${c.stage.name} 단계가 받은 바통`, text: last.run.baton! })}>받은 바통</Button>
                )}
                {c.runs.length > 1 && (
                  <div className="relay-rounds">
                    {c.runs.map((r) => (
                      <Button key={r.index} size="xs" variant={r.index === viewing ? "secondary" : "ghost"} aria-label={`${c.stage.name} ${r.run.round}회차 보기`} onClick={() => onView(r.index)}>{r.run.round}회차</Button>
                    ))}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <Dialog open={!!baton} onOpenChange={(open) => !open && setBaton(null)}>
        <DialogContent scrollable>
          <DialogHeader>
            <DialogTitle>{baton?.title}</DialogTitle>
            <DialogDescription>비서가 앞 단계의 답을 보고 적은 글입니다.</DialogDescription>
          </DialogHeader>
          <pre className="relay-baton-text">{baton?.text}</pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}
