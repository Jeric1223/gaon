import { useState } from "react";
import { riskOf } from "../../../shared/maker";
import type { PackManifest } from "../../../shared/pack";
import { Button } from "@/components/ui/button";
import { useStore } from "../store";

/**
 * 에이전트가 낸 팩 초안을 미리 보고 저장한다. commit 도구와 실행될 command는
 * 하나씩 체크해야 저장 버튼이 켜진다 — 체크한 목록이 그대로 서버의 확인 값이 된다.
 */
export function PackWizard({ draft, onClose }: { draft: PackManifest; onClose: () => void }) {
  const { writePack, saved } = useStore();
  const risk = riskOf(draft);
  const items = [...risk.commitTools.map((t) => `commit 도구: ${t}`), ...risk.commands.map((c) => `실행 command: ${c}`)];
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setChecked((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });
  return (
    <section className="step wizard">
      <h2 className="text-lg font-semibold tracking-tight">팩 저장: {draft.name}</h2>
      <small>{draft.description}</small>
      <pre className="perm-input">{JSON.stringify(draft, null, 2)}</pre>
      {items.length > 0 && (
        <div className="notice failed">
          <b>다음 항목은 내 컴퓨터에서 실제로 실행되거나 주문을 낼 수 있습니다. 하나씩 확인하세요:</b>
          {items.map((k) => (
            <label key={k}><input type="checkbox" checked={checked.has(k)} onChange={() => toggle(k)} /> {k}</label>
          ))}
        </div>
      )}
      {saved && <small>{saved}</small>}
      <div className="perm-actions">
        <Button disabled={checked.size !== items.length} onClick={() => writePack(draft, risk)}>저장</Button>
        <Button variant="outline" onClick={onClose}>닫기</Button>
      </div>
    </section>
  );
}
