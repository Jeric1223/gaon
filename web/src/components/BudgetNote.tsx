import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { cents, type BudgetBlock } from "../budget";
import { useStore } from "../store";

/** 오늘 남은 금액. 목표가 바뀔 때마다(비용을 쓰거나 잡아 둔 금액이 바뀐다) 다시 묻는다. */
export function useLeftUsd(): number | undefined {
  const load = useStore((s) => s.loadLimits);
  const goals = useStore((s) => s.goalHistory);
  useEffect(() => load(), [load, goals]);
  return useStore((s) => s.limits?.leftUsd);
}

interface Props {
  left: number | undefined;
  block?: BudgetBlock;
  onLower(maxUsd: number): void;
  /** 설정으로 가기 전에 적던 것을 맡긴다. */
  onLeave(): void;
}

/** 남은 금액과, 막혔으면 이유와 할 일. 상한은 사용자가 눌러야 바뀐다. */
export function BudgetNote({ left, block, onLower, onLeave }: Props) {
  const openSettings = useStore((s) => s.openSettings);
  if (left === undefined) return null;
  return (
    <div className="row budget">
      <span className="goal-num">오늘 남은 금액 ${cents(Math.max(0, left)).toFixed(2)}</span>
      {block && (
        <>
          <span className="warn" role="alert">{block.reason}</span>
          {block.lowered !== undefined && <Button size="xs" variant="outline" onClick={() => onLower(block.lowered!)}>남은 금액으로 낮추기</Button>}
          <Button size="xs" variant="outline" onClick={() => { onLeave(); openSettings("chief"); }}>하루 상한 설정 열기</Button>
        </>
      )}
    </div>
  );
}
