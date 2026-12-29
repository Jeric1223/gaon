import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ModelOption } from "../../../shared/protocol";
import { MAX_MODES, MAX_MODE_NAME, modeError, modesOf, useWorkModes, type WorkMode } from "../workModes";
import { EFFORT_LABEL } from "./SessionControls";

const SELECT = "h-8 rounded-md border bg-background px-2 text-sm";

/** 에이전트 하나의 작업 모드 목록과 편집. models는 열린 채팅에서 받은 목록이라 비어 있을 수 있다(그때는 이름만 고친다). */
export function WorkModeSettings({ harness, label, models }: { harness: string; label: string; models: ModelOption[] }) {
  const modes = useWorkModes((s) => modesOf(s.byHarness, harness));
  const setModes = useWorkModes((s) => s.setModes);
  // at이 modes.length면 새로 추가하는 중이다.
  const [editing, setEditing] = useState<{ at: number; draft: WorkMode } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const edit = (at: number, draft: WorkMode) => {
    setEditing({ at, draft });
    setError(null);
  };
  const change = (patch: Partial<WorkMode>) => edit(editing!.at, { ...editing!.draft, ...patch });
  const save = () => {
    const { at, draft } = editing!;
    const why = modeError(modes.filter((_, i) => i !== at), draft);
    if (why) return setError(why);
    const saved = { ...draft, name: draft.name.trim() };
    setModes(harness, at < modes.length ? modes.map((m, i) => (i === at ? saved : m)) : [...modes, saved]);
    setEditing(null);
  };
  const modelLabel = (id: string) => models.find((m) => m.id === id)?.label ?? id;

  const form = () => {
    const { draft } = editing!;
    const efforts = models.find((m) => m.id === draft.model)?.efforts ?? [];
    return (
      <form
        className="flex flex-wrap items-center gap-2 py-3"
        aria-label={`${label} 작업 모드 편집`}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Input autoFocus className="h-8 w-40" aria-label="모드 이름" placeholder="이름" maxLength={MAX_MODE_NAME} value={draft.name} onChange={(e) => change({ name: e.target.value })} />
        <select className={SELECT} aria-label="모드 모델" value={draft.model} onChange={(e) => change({ model: e.target.value, effort: undefined })}>
          <option value="">모델 고르기</option>
          {/* 저장된 값이 지금 목록에 없어도 바꾸지 않고 그대로 보인다. */}
          {draft.model && !models.some((m) => m.id === draft.model) && <option value={draft.model}>{draft.model} (목록에 없음)</option>}
          {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <select className={SELECT} aria-label="모드 추론 강도" value={draft.effort ?? ""} onChange={(e) => change({ effort: e.target.value || undefined })}>
          <option value="">기본 강도</option>
          {draft.effort && !efforts.includes(draft.effort) && <option value={draft.effort}>{EFFORT_LABEL[draft.effort] ?? draft.effort} (지원 확인 안 됨)</option>}
          {efforts.map((e) => <option key={e} value={e}>{EFFORT_LABEL[e] ?? e}</option>)}
        </select>
        <Button size="sm" type="submit">저장</Button>
        <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(null)}>취소</Button>
        {error && <p role="alert" className="basis-full text-xs text-destructive">{error}</p>}
      </form>
    );
  };

  return (
    <div data-slot="work-modes" data-harness={harness}>
      <div className="flex items-center justify-between gap-4 py-2">
        <div className="text-sm font-medium">{label}</div>
        <Button size="sm" variant="outline" aria-label={`${label} 작업 모드 추가`} disabled={!models.length || modes.length >= MAX_MODES || !!editing} onClick={() => edit(modes.length, { name: "", model: "" })}>
          추가
        </Button>
      </div>
      {!models.length && <p className="pb-2 text-xs text-muted-foreground">추가와 모델 고르기는 이 에이전트의 채팅을 한 번 연 뒤에 할 수 있습니다.</p>}
      {modes.map((m, i) =>
        editing?.at === i ? (
          <div key={m.name}>{form()}</div>
        ) : (
          <div key={m.name} data-mode={m.name} className="flex items-center gap-2 py-1.5">
            <span className="min-w-0 flex-1 truncate text-sm">{m.name}</span>
            <span className="text-xs text-muted-foreground">{modelLabel(m.model)} · {m.effort ? (EFFORT_LABEL[m.effort] ?? m.effort) : "기본 강도"}</span>
            <Button size="sm" variant="ghost" aria-label={`${m.name} 수정`} disabled={!!editing} onClick={() => edit(i, m)}>수정</Button>
            <Button size="sm" variant="ghost" aria-label={`${m.name} 삭제`} disabled={!!editing} onClick={() => setModes(harness, modes.filter((_, j) => j !== i))}>삭제</Button>
          </div>
        ),
      )}
      {editing?.at === modes.length && form()}
    </div>
  );
}
