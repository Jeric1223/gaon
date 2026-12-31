import type { UsageLimits } from "../../../shared/protocol";
import { useState } from "react";
import { usageRows } from "../usage";
import { Button } from "./ui/button";
import { UsageStats } from "./UsageStats";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

const clock = (at: number) => new Date(at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** 사용량 칩을 누르면 뜨는 창: Claude 요금제 창마다 막대와 리셋 시각, 이 채팅이 이번 실행에 쓴 비용. */
export function UsageDialog({ open, onOpenChange, limits, cost }: { open: boolean; onOpenChange: (open: boolean) => void; limits?: UsageLimits; cost?: number }) {
  const rows = limits ? usageRows(limits) : [];
  const [detail, setDetail] = useState(false);
  if (detail) return <UsageStats open onOpenChange={(o) => (setDetail(o), onOpenChange(o))} />;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>사용량</DialogTitle>
          <DialogDescription>Claude 요금제 사용률입니다. 몇 분마다, 창으로 돌아올 때 새로 받습니다.</DialogDescription>
        </DialogHeader>
        {rows.length > 0 ? (
          <ul className="usage-rows">
            {rows.map((r) => (
              <li key={r.name}>
                <div className="usage-row-head">
                  <span>{r.name}</span>
                  <span className={`usage-chip ${r.level}`}>{r.percent}%</span>
                </div>
                <div className="usage-bar" role="meter" aria-label={r.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.percent}>
                  <span className={r.level} style={{ width: `${Math.min(100, r.percent)}%` }} />
                </div>
                {r.reset && r.resetAt && <div className="usage-reset">{r.reset} ({clock(r.resetAt)})</div>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="usage-reset">요금제 사용률을 받지 못했습니다(로그인 전이거나 API 키 사용).</p>
        )}
        <div className="usage-row-head usage-cost">
          <span>이 채팅 비용 (앱을 켠 뒤)</span>
          <span>{cost ? `$${cost.toFixed(2)}` : "없음"}</span>
        </div>
        <Button size="sm" variant="outline" onClick={() => setDetail(true)}>자세히</Button>
      </DialogContent>
    </Dialog>
  );
}
