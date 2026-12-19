import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { GoalStart } from "../../../shared/protocol";

interface Props {
  text: string;
  /** 채팅이 응답 중이면 시작할 수 없다. */
  busy: boolean;
  onStart(start: GoalStart): void;
  onCancel(): void;
}

/** /goal 뒤에 뜨는 설정 상자. 시작을 눌러야 비서가 돈다. */
export function GoalStartBox({ text, busy, onStart, onCancel }: Props) {
  const [autonomy, setAutonomy] = useState<"ask-user" | "auto">("ask-user");
  const [maxSteps, setMaxSteps] = useState("30");
  const [model, setModel] = useState("sonnet");
  return (
    <div className="goal-start" role="group" aria-label="목표 시작">
      <p>{text}</p>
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
        <Button size="xs" disabled={busy} onClick={() => onStart({ text, autonomy, model, maxSteps: Number(maxSteps) || 30 })}>시작</Button>
        <Button size="xs" variant="ghost" onClick={onCancel}>취소</Button>
        {busy && <span className="warn">응답이 끝난 뒤 시작할 수 있습니다</span>}
      </div>
    </div>
  );
}
