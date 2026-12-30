import { ShieldAlert } from "lucide-react";
import type { Permission } from "../store";
import { toolSummary } from "../tools";
import { ToolInput } from "./ToolChip";

// "이번 한 번 허용/거부"만 제공한다. 항상 허용 선택지는 두지 않는다.
// 동의 화면이라 도구 이름은 줄이지 않는다(mcp__<server>__ 접두어가 출처다).
export function PermissionCard({ p, onAnswer }: { p: Omit<Permission, "at">; onAnswer: (allow: boolean) => void }) {
  const summary = toolSummary(p.tool, p.input);
  return (
    <div className="perm-card" data-request role="alertdialog" aria-label="권한 요청">
      <div className="perm-title">
        <ShieldAlert aria-hidden />
        <div>
          {p.stage ? `'${p.stage}' 단계의 에이전트가` : "에이전트가"} <b>{p.tool}</b>
          {p.server ? ` (${p.server})` : ""} 실행을 요청했습니다
          {p.why && <span className="perm-why">나에게 온 이유: {p.why}</span>}
          {summary && <code className="perm-summary">{summary}</code>}
        </div>
      </div>
      {p.input !== undefined && <ToolInput name={p.tool} input={p.input} />}
      <div className="perm-actions">
        <button onClick={() => onAnswer(true)}>이번 한 번 허용</button>
        <button className="secondary" onClick={() => onAnswer(false)}>거부</button>
      </div>
    </div>
  );
}
