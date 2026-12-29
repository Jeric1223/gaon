import { useState } from "react";
import { currentModel } from "../effort";
import type { ChatSettings, ModelOption, PermissionMode } from "../../../shared/protocol";
import { applyMode, currentMode, modeBlock, type WorkMode } from "../workModes";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

export const PERMISSION_LABEL: Record<PermissionMode, string> = {
  default: "매번 묻기",
  acceptEdits: "편집 자동 허용",
  plan: "계획 모드",
  bypassPermissions: "전체 허용",
};
export const EFFORT_LABEL: Record<string, string> = { low: "낮음", medium: "보통", high: "높음", xhigh: "매우 높음", max: "최대" };

/** 컴포저 아래 모델·추론 강도·권한 모드 선택. 바꾼 값은 다음 턴부터 적용된다. */
export function SessionControls({ options, settings, onChange, forDefault, modes = [] }: {
  options: { models: ModelOption[]; permissionModes: PermissionMode[] };
  settings: ChatSettings;
  onChange: (s: ChatSettings) => void;
  /** 설정 화면에서 새 채팅의 기본값을 고를 때. */
  forDefault?: boolean;
  /** 이 에이전트의 작업 모드. 비면 선택칸을 숨긴다. */
  modes?: WorkMode[];
}) {
  const { models, permissionModes } = options;
  // "전체 허용"은 도구를 하나도 묻지 않고 실행하므로 고를 때 한 번 확인한다.
  const [confirmBypass, setConfirmBypass] = useState(false);
  const bypass = settings.permissionMode === "bypassPermissions";
  const setPermission = (p: PermissionMode) => (p === "bypassPermissions" ? setConfirmBypass(true) : onChange({ ...settings, permissionMode: p }));
  const hasDefault = models.some((m) => m.id === "default");
  const { id: modelId, model } = currentModel(models, settings);
  const efforts = model?.efforts ?? [];
  const mode = currentMode(modes, modelId, settings.effort);
  const setModel = (id: string) => {
    const next = models.find((m) => m.id === id);
    // 새 모델이 지원하지 않는 강도는 버리고 그 모델의 기본값으로 돌아간다.
    const effort = settings.effort && next?.efforts.includes(settings.effort) ? settings.effort : undefined;
    onChange({ ...settings, model: id || undefined, effort });
  };
  return (
    <div className="session-controls">
      {modes.length > 0 && models.length > 0 && (
        <select aria-label="작업 모드" value={mode?.name ?? ""} onChange={(e) => {
          const next = modes.find((m) => m.name === e.target.value);
          if (next) onChange(applyMode(settings, next));
        }}>
          {!mode && <option value="" disabled>직접 설정</option>}
          {modes.map((m) => {
            const why = modeBlock(m, models);
            return <option key={m.name} value={m.name} disabled={!!why}>{why ? `${m.name} (${why})` : m.name}</option>;
          })}
        </select>
      )}
      {models.length > 0 && (
        <select aria-label="모델" value={modelId} onChange={(e) => setModel(e.target.value)}>
          {!hasDefault && <option value="">기본 모델</option>}
          {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      )}
      {efforts.length > 0 && (
        <select aria-label="추론 강도" value={settings.effort ?? ""} onChange={(e) => onChange({ ...settings, effort: e.target.value || undefined })}>
          <option value="">{model?.defaultEffort ? `기본(${EFFORT_LABEL[model.defaultEffort] ?? model.defaultEffort})` : "기본 강도"}</option>
          {efforts.map((e) => <option key={e} value={e}>{EFFORT_LABEL[e] ?? e}</option>)}
        </select>
      )}
      {permissionModes.length > 0 && (
        <select aria-label="권한 모드" className={bypass ? "danger" : undefined} value={settings.permissionMode ?? "default"}
          onChange={(e) => setPermission(e.target.value as PermissionMode)}>
          {permissionModes.map((p) => <option key={p} value={p}>{PERMISSION_LABEL[p]}</option>)}
        </select>
      )}
      <Dialog open={confirmBypass} onOpenChange={setConfirmBypass}>
        <DialogContent size="compact" initialFocus="cancel">
          <DialogHeader>
            <DialogTitle>{forDefault ? '새 채팅을 모두 "전체 허용"으로 시작할까요?' : '이 채팅을 "전체 허용"으로 바꿀까요?'}</DialogTitle>
            <DialogDescription>
              파일 수정과 명령 실행을 하나도 묻지 않고 바로 합니다. 지우기·push 같은 되돌리기 어려운 명령도 그대로 실행됩니다.{" "}
              {forDefault
                ? "앞으로 여는 채팅과 Claude 터미널에 모두 적용됩니다. 직접 고른 가지로 여는 worktree 채팅은 남의 코드일 수 있어 빼 둡니다."
                : "다음 턴부터 이 채팅에만 적용되고, 켜져 있는 동안 탭과 입력창에 표시됩니다."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" data-dialog-cancel onClick={() => setConfirmBypass(false)}>취소</Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmBypass(false);
                onChange({ ...settings, permissionMode: "bypassPermissions" });
              }}
            >
              전체 허용으로 바꾸기
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const compact = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : String(n));

/** 컨텍스트 사용량 링(Orca의 컨텍스트 링 UX를 따름). 창 크기를 모르면 토큰 수만 보인다. */
export function ContextRing({ tokens, window }: { tokens: number; window?: number }) {
  if (!window) return <span className="context-ring" title={`컨텍스트 ${tokens.toLocaleString()} 토큰`}>{compact(tokens)}</span>;
  const ratio = Math.min(tokens / window, 1);
  const pct = Math.round(ratio * 100);
  const level = ratio >= 0.95 ? "bad" : ratio >= 0.8 ? "warn" : "";
  const label = `컨텍스트 ${tokens.toLocaleString()} / ${window.toLocaleString()} 토큰 (${pct}%)`;
  const r = 6;
  const c = 2 * Math.PI * r;
  return (
    <span className={`context-ring ${level}`} title={label} aria-label={label} role="img">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r={r} className="track" />
        <circle cx="8" cy="8" r={r} className="fill" strokeDasharray={c} strokeDashoffset={c * (1 - ratio)} transform="rotate(-90 8 8)" />
      </svg>
      {pct}%
    </span>
  );
}
