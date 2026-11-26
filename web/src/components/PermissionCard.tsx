import type { Permission } from "../store";

// "이번 한 번 허용/거부"만 제공한다. 항상 허용 선택지는 두지 않는다.
export function PermissionCard({ p, onAnswer }: { p: Permission; onAnswer: (allow: boolean) => void }) {
  return (
    <div className="perm-card" role="alertdialog" aria-label="권한 요청">
      <div className="perm-title">
        에이전트가 <b>{p.tool}</b>
        {p.server ? ` (${p.server})` : ""} 실행을 요청했습니다
      </div>
      {p.input !== undefined && <pre className="perm-input">{JSON.stringify(p.input, null, 2)}</pre>}
      <div className="perm-actions">
        <button onClick={() => onAnswer(true)}>이번 한 번 허용</button>
        <button className="secondary" onClick={() => onAnswer(false)}>거부</button>
      </div>
    </div>
  );
}
