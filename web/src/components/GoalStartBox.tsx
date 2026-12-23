import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { GoalStart } from "../../../shared/protocol";
import { activeWorkspaceView, useStore } from "../store";
import { issueGoal } from "../slash";

interface Props {
  text: string;
  /** 채팅이 응답 중이면 시작할 수 없다. */
  busy: boolean;
  onStart(start: GoalStart): void;
  /** 분업: 하위 작업으로 나눈다(실행은 목록을 승인한 뒤). */
  onSquad(text: string, maxUsd?: number): void;
  onCancel(): void;
}

/** "HH:MM"의 다음 시각. 비었으면 undefined(바로 시작). */
function nextTime(at: string): number | undefined {
  if (!at) return undefined;
  const [h, m] = at.split(":").map(Number);
  const d = new Date();
  d.setHours(h!, m!, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** /goal 뒤에 뜨는 설정 상자. 시작을 눌러야 비서가 돈다. */
export function GoalStartBox({ text, busy, onStart, onSquad, onCancel }: Props) {
  const [autonomy, setAutonomy] = useState<"ask-user" | "auto">("ask-user");
  const [maxSteps, setMaxSteps] = useState("30");
  const [model, setModel] = useState("sonnet");
  const [maxUsd, setMaxUsd] = useState("");
  const [verify, setVerify] = useState("");
  const [at, setAt] = useState("");
  const [daily, setDaily] = useState(false);
  const [split, setSplit] = useState(false);
  // "/goal #12"면 이슈를 읽어 채운다. 남이 쓴 글일 수 있어 고쳐 본 뒤에만 시작한다.
  const number = Number(/^#(\d+)$/.exec(text)?.[1] ?? 0);
  const loadGitIssue = useStore((s) => s.loadGitIssue);
  const loaded = useStore((s) => s.gitIssue[activeWorkspaceView(s)?.id ?? ""]);
  const answer = number && loaded?.number === number ? loaded : undefined;
  const [edited, setEdited] = useState<string | null>(null);
  useEffect(() => {
    setEdited(null);
    if (number) loadGitIssue(number);
  }, [number, loadGitIssue]);
  const issue = answer?.issue;
  const goalText = !number ? text : (edited ?? (issue ? issueGoal(issue) : ""));
  return (
    <div className="goal-start" role="group" aria-label="목표 시작">
      {!number ? (
        <p>{text}</p>
      ) : issue ? (
        <>
          <textarea aria-label="목표 내용" rows={5} value={goalText} onChange={(e) => setEdited(e.target.value)} />
          <span className="warn">이슈는 다른 사람이 쓴 글일 수 있습니다. 읽고 고친 뒤 시작하세요.</span>
        </>
      ) : (
        <p>{answer ? `이슈 #${number}를 읽지 못했습니다. gh 설치·로그인과 번호를 확인하세요.` : `이슈 #${number} 읽는 중…`}</p>
      )}
      <label>
        <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} /> 분업: 하위 작업으로 나눠 worktree별로 동시에(최대 3개) 돌리기
      </label>
      {split ? (
        <>
          <div className="row">
            <label>
              전체 비용 상한($) <input type="number" min={0} step="0.5" placeholder="없음" value={maxUsd} onChange={(e) => setMaxUsd(e.target.value)} />
            </label>
            <span className="warn">나누기는 모델을 1회 호출합니다. 하위 작업은 목록을 승인한 뒤에 시작합니다.</span>
          </div>
          <div className="row">
            <Button size="xs" disabled={!goalText.trim()} onClick={() => onSquad(goalText, Number(maxUsd) || undefined)}>나누기</Button>
            <Button size="xs" variant="ghost" onClick={onCancel}>취소</Button>
          </div>
        </>
      ) : (
        <>
      <fieldset>
        <label>
          <input type="radio" name="autonomy" checked={autonomy === "ask-user"} onChange={() => setAutonomy("ask-user")} /> 질문은 비서가 답하고, 권한은 내가 승인
        </label>
        <label>
          <input type="radio" name="autonomy" checked={autonomy === "auto"} onChange={() => setAutonomy("auto")} /> 권한까지 비서에게 맡기기
        </label>
        {autonomy === "auto" && <span className="warn">권한을 비서가 대신 승인합니다. 명령 실행·파일 수정이 확인 없이 진행됩니다.</span>}
      </fieldset>
      <div className="row">
        <label>
          지시 상한 <input type="number" min={1} value={maxSteps} onChange={(e) => setMaxSteps(e.target.value)} />
        </label>
        <label>
          비서 모델{" "}
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="sonnet">sonnet</option>
            <option value="opus">opus</option>
            <option value="haiku">haiku</option>
          </select>
        </label>
      </div>
      <div className="row">
        <label>
          완료 검사 명령 <input type="text" placeholder="예: bun test (비우면 비서 판단만)" value={verify} onChange={(e) => setVerify(e.target.value)} />
        </label>
        <label>
          비용 상한($) <input type="number" min={0} step="0.5" placeholder="없음" value={maxUsd} onChange={(e) => setMaxUsd(e.target.value)} />
        </label>
      </div>
      <div className="row">
        <label>
          시작 시각 <input type="time" value={at} onChange={(e) => setAt(e.target.value)} />
        </label>
        {at && (
          <label>
            <input type="checkbox" checked={daily} onChange={(e) => setDaily(e.target.checked)} /> 매일 반복(완료하면 다음 날 다시)
          </label>
        )}
        {at && <span className="warn">앱이 켜져 있어야 시작합니다. 지난 시각이면 내일 시작합니다.</span>}
      </div>
      <div className="row">
        <Button size="xs" disabled={busy || !goalText.trim()} onClick={() => onStart({ text: goalText, autonomy, model, maxSteps: Number(maxSteps) || 30, maxUsd: Number(maxUsd) || undefined, verify: verify.trim() || undefined, startAt: nextTime(at), repeat: at && daily ? "daily" : undefined })}>{at ? "예약" : "시작"}</Button>
        <Button size="xs" variant="ghost" onClick={onCancel}>취소</Button>
        {busy && <span className="warn">응답이 끝난 뒤 시작할 수 있습니다</span>}
      </div>
        </>
      )}
    </div>
  );
}
