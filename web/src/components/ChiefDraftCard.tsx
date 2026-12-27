import { useState } from "react";
import type { ChiefDraft, ChiefState, GoalDraftContent, GoalStatus, Merged } from "../../../shared/protocol";
import { Button } from "@/components/ui/button";
import { useStore } from "../store";

const STATUS: Record<GoalStatus, string> = {
  scheduled: "예약됨",
  running: "작업 중",
  deciding: "판단 중",
  "waiting-user": "답이나 권한 승인을 기다림",
  paused: "일시정지",
  done: "완료",
  stopped: "중단됨",
  failed: "실패",
};

/** 화면의 입력값 → 보낼 내용. 비어 있는 것은 뺀다. */
const content = (f: Fields): GoalDraftContent => ({
  projectId: f.projectId,
  text: f.text,
  ...(f.verify.trim() ? { verify: f.verify } : {}),
  ...(f.maxUsd.trim() ? { maxUsd: Number(f.maxUsd) } : {}),
  maxSteps: Number(f.maxSteps),
  autonomy: f.autonomy,
  ...(f.worktree ? { worktree: true as const } : {}),
});

interface Fields {
  projectId: string;
  text: string;
  verify: string;
  maxUsd: string;
  maxSteps: string;
  autonomy: "ask-user" | "auto";
  worktree: boolean;
}

/** 끝난 worktree 목표에만 보인다. 누르면 비교 창이 열리고, 합치기는 그 창에서 따로 누른다. */
export function CompareButton({ compare, disabled, onClick }: { compare?: { merged?: Merged }; disabled: boolean; onClick(): void }) {
  if (!compare) return null;
  return (
    <>
      <Button size="sm" variant="outline" disabled={disabled} onClick={onClick}>비교</Button>
      {compare.merged && <span className="chief-tool">{compare.merged.into}에 합침</span>}
    </>
  );
}

/** 비서가 올린 목표 초안. 여기서 고치고 "시작"을 눌러야 실행된다. */
export function ChiefDraftCard({ draft, projects, compare, onCompare }: { draft: ChiefDraft; projects: ChiefState["projects"]; compare?: { merged?: Merged }; onCompare(goalId: string): void }) {
  const { startDraft, cancelDraft, openGoalChat, connected } = useStore();
  const asked = useStore((s) => s.chiefConfirm[draft.id]);
  const [fields, setFields] = useState<Fields>({
    projectId: draft.projectId ?? "",
    text: draft.text,
    verify: draft.verify ?? "",
    maxUsd: draft.maxUsd === undefined ? "" : String(draft.maxUsd),
    maxSteps: String(draft.maxSteps),
    autonomy: draft.autonomy,
    worktree: !!draft.worktree,
  });
  const set = (patch: Partial<Fields>) => setFields((f) => ({ ...f, ...patch }));
  const project = projects.find((p) => p.id === (draft.status === "open" ? fields.projectId : draft.projectId));

  if (draft.status !== "open") {
    return (
      <div className="chief-draft" aria-label="목표 초안">
        <b>{project?.name ?? "목록에서 빠진 프로젝트"}{draft.worktree && draft.status !== "cancelled" ? " (worktree)" : ""} · {draft.status === "cancelled" ? "버림" : draft.status === "starting" ? "시작을 확인하지 못함" : STATUS[draft.goalStatus ?? "running"]}</b>
        <p className="chief-draft-text">{draft.text}</p>
        {draft.status === "starting" && <p className="chief-tool">시작하는 중이거나 시작하다 앱이 꺼졌습니다. 다시 시작하지 않습니다. 프로젝트의 목표를 확인해 주세요.</p>}
        {draft.goalReason && <p className="warn">{draft.goalReason}</p>}
        {draft.goalId && <div className="chief-draft-row"><Button size="sm" variant="outline" disabled={!connected} onClick={() => openGoalChat(draft.goalId!)}>채팅 열기</Button><CompareButton compare={compare} disabled={!connected} onClick={() => onCompare(draft.goalId!)} /></div>}
      </div>
    );
  }

  const next = content(fields);
  // 되물은 뒤에 무엇이든 고쳤으면 그 확인은 쓰지 않는다.
  const confirming = asked && JSON.stringify(asked.content) === JSON.stringify({ ...next, text: next.text.trim(), ...(next.verify ? { verify: next.verify.trim() } : {}) }) ? asked : undefined;
  const ready = connected && !!project && !!fields.text.trim();
  return (
    <div className="chief-draft" role="group" aria-label="목표 초안">
      <b>목표 초안</b>
      <label>
        프로젝트
        <select aria-label="프로젝트" value={fields.projectId} onChange={(e) => set({ projectId: e.target.value })}>
          <option value="">프로젝트를 골라 주세요</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.path}</option>)}
        </select>
      </label>
      <label>
        목표
        <textarea aria-label="목표 글" rows={3} value={fields.text} onChange={(e) => set({ text: e.target.value })} />
      </label>
      <label>
        완료 검사 명령
        <textarea aria-label="완료 검사 명령" rows={1} placeholder="없음" value={fields.verify} onChange={(e) => set({ verify: e.target.value })} />
      </label>
      <div className="chief-draft-row">
        <label>비용 상한($) <input aria-label="비용 상한" type="number" min={0} step="0.5" placeholder="없음" value={fields.maxUsd} onChange={(e) => set({ maxUsd: e.target.value })} /></label>
        <label>지시 상한 <input aria-label="지시 상한" type="number" min={1} max={100} value={fields.maxSteps} onChange={(e) => set({ maxSteps: e.target.value })} /></label>
      </div>
      <label className="chief-draft-check">
        <input type="radio" name={`autonomy-${draft.id}`} checked={fields.autonomy === "ask-user"} onChange={() => set({ autonomy: "ask-user" })} /> 질문은 비서가 답하고, 권한은 내가 승인
      </label>
      <label className="chief-draft-check">
        <input type="radio" name={`autonomy-${draft.id}`} checked={fields.autonomy === "auto"} onChange={() => set({ autonomy: "auto" })} /> 권한까지 맡기기
      </label>
      {fields.autonomy === "auto" && <p className="warn">작업 채팅의 파일 수정과 명령 실행을 확인 없이 허용합니다. 위험한 명령과 삭제·배포를 묻는 질문은 그대로 나에게 묻습니다.</p>}
      <label className="chief-draft-check">
        <input type="checkbox" checked={fields.worktree} onChange={(e) => set({ worktree: e.target.checked })} /> worktree에서 하기
      </label>
      {fields.worktree && <p className="chief-tool">프로젝트 폴더와 섞이지 않는 새 작업 폴더에서 합니다. 마지막 커밋에서 시작하므로 커밋하지 않은 변경은 들어가지 않습니다.</p>}
      {draft.error && <p className="attach-error" role="alert">{draft.error}</p>}
      {draft.folderBusy && !fields.worktree && (
        <div className="chief-draft-row">
          <Button size="sm" variant="outline" disabled={!ready} onClick={() => (set({ worktree: true }), startDraft(draft.id, { ...next, worktree: true }))}>worktree에서 시작</Button>
        </div>
      )}
      {confirming ? (
        <div className="chief-confirm" role="alertdialog" aria-label="완료 검사 명령 확인">
          <p><b>{confirming.project.name}</b> ({confirming.project.path}){confirming.content.worktree ? "의 새 worktree" : ""}에서 이 명령을 실행합니다.</p>
          <pre>{confirming.content.verify}</pre>
          <Button size="sm" disabled={!connected} onClick={() => startDraft(draft.id, confirming.content, confirming.token)}>이대로 시작</Button>
        </div>
      ) : (
        <div className="chief-draft-row">
          <Button size="sm" disabled={!ready} onClick={() => startDraft(draft.id, next)}>시작</Button>
          <Button size="sm" variant="outline" disabled={!connected} onClick={() => cancelDraft(draft.id)}>버리기</Button>
        </div>
      )}
    </div>
  );
}
