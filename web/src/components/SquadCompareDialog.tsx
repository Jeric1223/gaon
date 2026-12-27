import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { GoalStatus, Merged, SquadCompare, SquadFile, SquadTask } from "../../../shared/protocol";
import { useStore, type CompareState } from "../store";
import { DiffView } from "./DiffView";

const STATUS: Record<SquadFile["status"], string> = { A: "추가", M: "수정", D: "삭제", R: "이름 변경", C: "복사", T: "종류 변경" };

/** 하위 작업의 변경을 보고, 여기서 누르면 현재 가지에 합친다. 합치는 길은 이 창의 버튼뿐이다. */
export function SquadCompareDialog({ squadId, task, status, onClose }: { squadId: string; task: SquadTask; status: string; onClose(): void }) {
  const state = useStore((s) => s.squadCompare[`${squadId}/${task.id}`]);
  const compare = useStore((s) => s.compareSquadTask);
  const merge = useStore((s) => s.mergeSquadTask);
  useEffect(() => compare(squadId, task.id), [squadId, task.id, compare]);
  return (
    <CompareDialog
      title={`${task.name} 비교 · ${status}`}
      warning={task.status !== "done" ? `끝내지 못한 작업입니다(${status}). 내용을 확인한 뒤 합치세요.` : undefined}
      state={state}
      merged={task.merged}
      onCompare={() => compare(squadId, task.id)}
      onMerge={(view) => merge(squadId, task.id, view)}
      onClose={onClose}
    />
  );
}

/** 비서가 worktree에서 돌려 끝난 목표의 변경. 분업과 같은 창이다. */
export function ChiefCompareDialog({ goalId, target, status, merged, onClose }: { goalId: string; target: string; status: GoalStatus; merged?: Merged; onClose(): void }) {
  const state = useStore((s) => s.chiefCompare[goalId]);
  const compare = useStore((s) => s.compareChiefGoal);
  const merge = useStore((s) => s.mergeChiefGoal);
  useEffect(() => compare(goalId), [goalId, compare]);
  const ended = status === "failed" ? "실패" : "중단";
  return (
    <CompareDialog
      title={`${target} 비교`}
      warning={status !== "done" ? `끝내지 못한 목표입니다(${ended}). 내용을 확인한 뒤 합치세요.` : undefined}
      state={state}
      merged={merged}
      onCompare={() => compare(goalId)}
      onMerge={(view) => merge(goalId, view)}
      onClose={onClose}
    />
  );
}

function CompareDialog({ title, warning, state, merged: before, onCompare, onMerge, onClose }: { title: string; warning?: string; state?: CompareState; merged?: Merged; onCompare(): void; onMerge(view: SquadCompare): void; onClose(): void }) {
  const view = state?.view;
  const merged = !!view && before?.tree === view.tree;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="squad-compare sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {warning && <p className="text-sm squad-compare-warn">{warning}</p>}
        {state?.notice && <p role="status" className="text-sm">{state.notice}</p>}
        {state?.error && <p role="alert" className="squad-compare-error">{state.error}</p>}
        {!view && state?.busy && <p className="text-sm text-muted-foreground">비교하는 중…</p>}
        {view && (
          <div className="squad-compare-body">
            <p className="squad-compare-into">
              <code>{view.branch}</code> → <code>{view.into || "(분리된 HEAD)"}</code> <span>{view.head.slice(0, 10)}</span>
            </p>
            {merged && <p className="text-sm">{before!.into}에 합친 내용입니다.</p>}
            {view.conflicts.length > 0 && <p role="alert" className="squad-compare-error">합치면 충돌합니다: {view.conflicts.join(", ")}</p>}
            {view.files.length === 0 ? (
              <p className="text-sm text-muted-foreground">합칠 변경이 없습니다.</p>
            ) : (
              <ul className="squad-files" aria-label="바뀐 파일">
                {view.files.map((f) => (
                  <li key={f.path}>
                    <span className="squad-file-status">{STATUS[f.status]}</span>
                    <span className="squad-file-path">{f.from ? `${f.from} → ${f.path}` : f.path}</span>
                    {f.binary && <span className="squad-file-tag">바이너리</span>}
                    {f.uncommitted && <span className="squad-file-tag">커밋 안 됨</span>}
                    {f.ignored && <span className="squad-file-tag warn">무시 규칙에 걸리는 파일</span>}
                  </li>
                ))}
              </ul>
            )}
            {view.files.some((f) => f.uncommitted) && <p className="text-xs text-muted-foreground">커밋 안 된 변경은 합치기 전에 {view.branch}에 커밋합니다. git이 무시하는 파일은 넣지 않습니다.</p>}
            {view.diffs.map((d) => (
              <details key={d.path}>
                <summary>{d.path} <span className="ok">+{d.added}</span> <span className="bad">−{d.removed}</span></summary>
                <DiffView diff={d} />
              </details>
            ))}
            {view.truncated && <p className="text-xs text-muted-foreground">파일이 많아 앞부분만 보여 줍니다. 나머지는 터미널에서 확인하세요.</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>닫기</Button>
          <Button variant="ghost" size="sm" disabled={state?.busy} onClick={onCompare}>다시 비교</Button>
          {view && (
            <Button size="sm" disabled={state?.busy || merged || !view.into || view.files.length === 0 || view.conflicts.length > 0} onClick={() => onMerge(view)}>
              {view.into || "현재 가지"}에 합치기
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
