import { useEffect, useState } from "react";
import { useStore } from "../store";

const RULES = "automation/rules.json";
const krw = (n: number) => `${n.toLocaleString("ko-KR")}원`;

function limits(value: unknown): { perOrder?: number; week?: number } {
  const g = (value as { guardrails?: Record<string, unknown> } | null)?.guardrails;
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  return { perOrder: num(g?.max_order_krw), week: num(g?.max_week_krw) };
}

/** 쉘 최상위 DOM(iframe 밖)에 렌더링한다. 신뢰된(사용자가 만든) 클릭만 승인으로 인정한다. */
export function ApprovalDialog() {
  const { dialog, approvals, data, approve, rejectApproval, closeApproval, getData } = useStore();
  const [sent, setSent] = useState(false);
  useEffect(() => {
    setSent(false);
    if (dialog) getData(RULES);
  }, [dialog?.id, dialog?.nonce]);
  if (!dialog) return null;
  const a = approvals.find((x) => x.id === dialog.id);
  if (!a) return null;

  const rules = data[RULES]?.data;
  const lim = rules?.kind === "json" ? limits(rules.value) : {};
  const pending = a.status === "pending" && !sent;
  const click = (fn: () => void) => (e: React.MouseEvent) => {
    if (!e.nativeEvent.isTrusted) return;
    fn();
  };

  return (
    <div className="dialog-backdrop">
      <div className="dialog" role="dialog" aria-modal="true" aria-label="주문 승인">
        <h2>주문 승인</h2>
        <dl>
          <dt>도구</dt><dd>{a.request.tool}</dd>
          {a.request.symbol && (<><dt>종목</dt><dd>{a.request.symbol}</dd></>)}
          <dt>금액</dt><dd>{krw(a.request.amountKrw)}{lim.perOrder !== undefined && ` / 1회 한도 ${krw(lim.perOrder)}`}</dd>
          <dt>이번 주 사용</dt>
          <dd>{krw(dialog.weekSpentKrw)}{lim.week !== undefined && ` / 주간 한도 ${krw(lim.week)}`}</dd>
        </dl>
        <pre className="perm-input">{JSON.stringify({ args: a.request.args, preview: a.preview }, null, 2)}</pre>
        {a.status === "failed" && (
          <div className="notice failed">
            <b>실행하지 않았습니다</b>
            <ul>{(a.reasons ?? []).map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
        )}
        {a.status === "done" && <div className="notice">제출했습니다</div>}
        {a.status === "rejected" && <div className="notice">거절했습니다</div>}
        {a.status === "submitting" && <div className="notice">제출 중…</div>}
        <div className="perm-actions">
          {a.status === "pending" || a.status === "submitting" ? (
            <>
              <button
                disabled={!pending}
                onClick={click(() => {
                  setSent(true);
                  approve(a.id, dialog.nonce);
                })}
              >
                승인하고 주문
              </button>
              <button className="secondary" disabled={!pending} onClick={click(() => rejectApproval(a.id))}>거절</button>
            </>
          ) : (
            <button onClick={closeApproval}>닫기</button>
          )}
        </div>
      </div>
    </div>
  );
}
