import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ModelOption, PermissionMode, RelayStage } from "../../../shared/protocol";
import { modeBlock, MAX_MODE_NAME, type WorkMode } from "../workModes";
import { PERMISSION_LABEL } from "./SessionControls";

export interface StageRow {
  name: string;
  /** 고른 작업 모드의 이름. */
  mode: string;
}

export const DEFAULT_STAGES: StageRow[] = [
  { name: "계획", mode: "설계" },
  { name: "구현", mode: "구현" },
  { name: "검증", mode: "검증" },
];
const MIN = 2;
const MAX = 5;

/** 고른 모드의 지금 값을 단계에 복사한다. 이름이 비었거나 고를 수 없는 모드가 있으면 null. */
export function stagesOf(rows: StageRow[], modes: WorkMode[], models: ModelOption[]): RelayStage[] | null {
  const out: RelayStage[] = [];
  for (const row of rows) {
    const mode = modes.find((m) => m.name === row.mode);
    if (!row.name.trim() || !mode || modeBlock(mode, models)) return null;
    out.push({ name: row.name.trim(), model: mode.model, ...(mode.effort ? { effort: mode.effort } : {}) });
  }
  return out.length >= MIN && out.length <= MAX ? out : null;
}

export function RelayStageEditor({ rows, onChange, modes, models, permissionMode }: {
  rows: StageRow[];
  onChange(rows: StageRow[]): void;
  modes: WorkMode[];
  models: ModelOption[];
  permissionMode: PermissionMode;
}) {
  const set = (i: number, patch: Partial<StageRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <fieldset className="relay-stages" aria-label="이어달리기 단계 구성">
      {rows.map((row, i) => (
        <div key={i} className="row">
          <span>{i + 1}</span>
          <input type="text" aria-label={`${i + 1}단계 이름`} maxLength={MAX_MODE_NAME} value={row.name} onChange={(e) => set(i, { name: e.target.value })} />
          <select aria-label={`${i + 1}단계 작업 모드`} value={modes.some((m) => m.name === row.mode) ? row.mode : ""} onChange={(e) => set(i, { mode: e.target.value })}>
            <option value="" disabled>작업 모드 고르기</option>
            {modes.map((m) => {
              const why = modeBlock(m, models);
              return <option key={m.name} value={m.name} disabled={!!why}>{why ? `${m.name} (${why})` : m.name}</option>;
            })}
          </select>
          <Button size="icon-xs" variant="ghost" aria-label={`${i + 1}단계 빼기`} disabled={rows.length <= MIN} onClick={() => onChange(rows.filter((_, j) => j !== i))}><X /></Button>
        </div>
      ))}
      <div className="row">
        <Button size="xs" variant="ghost" disabled={rows.length >= MAX} onClick={() => onChange([...rows, { name: "", mode: "" }])}><Plus />단계 추가</Button>
        <span>권한 모드: <b>{PERMISSION_LABEL[permissionMode]}</b> (이 채팅의 값을 모든 단계가 따릅니다)</span>
      </div>
      {!stagesOf(rows, modes, models) && <span className="warn">단계마다 이름과 고를 수 있는 작업 모드가 필요합니다{modes.length === 0 && ". 설정 > 에이전트에서 작업 모드를 먼저 만드세요"}</span>}
    </fieldset>
  );
}
