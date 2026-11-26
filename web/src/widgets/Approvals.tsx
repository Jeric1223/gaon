import { useEffect } from "react";
import { useStore } from "../store";

const LABEL = { pending: "대기", submitting: "제출 중", done: "완료", rejected: "거절", failed: "실패" } as const;

export function Approvals() {
  const approvals = useStore((s) => s.approvals);
  const listApprovals = useStore((s) => s.listApprovals);
  const openApproval = useStore((s) => s.openApproval);
  useEffect(() => {
    listApprovals();
  }, []);
  if (approvals.length === 0) return <div className="w-state">대기 중인 주문이 없습니다</div>;
  return (
    <table className="w-table">
      <thead><tr><th>도구</th><th>종목</th><th>금액(원)</th><th>상태</th><th /></tr></thead>
      <tbody>
        {approvals.map((a) => (
          <tr key={a.id}>
            <td>{a.request.tool}</td>
            <td>{a.request.symbol ?? "—"}</td>
            <td>{a.request.amountKrw.toLocaleString("ko-KR")}</td>
            <td>{LABEL[a.status]}</td>
            <td>{a.status === "pending" && <button onClick={() => openApproval(a.id)}>검토</button>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
