import { useState } from "react";
import type { SkillDraft } from "../../../shared/maker";
import { useStore } from "../store";

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

/** 입력 → 미리보기 → 저장. 에이전트 제안을 수락하면 initial로 미리 채워진다. */
export function SkillWizard({ initial, onClose }: { initial?: SkillDraft; onClose: () => void }) {
  const { saveSkill, saved } = useStore();
  const [d, setD] = useState<SkillDraft>(initial ?? { name: "", description: "", body: "" });
  const [preview, setPreview] = useState(false);
  const valid = NAME_RE.test(d.name) && d.description.trim() !== "" && d.body.trim() !== "";
  const set = (k: keyof SkillDraft) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });
  return (
    <section className="step wizard">
      <h2>스킬 만들기</h2>
      {!preview ? (
        <>
          <label>이름 (영문 소문자·숫자·-)<input value={d.name} onChange={set("name")} /></label>
          {d.name !== "" && !NAME_RE.test(d.name) && <small>영문 소문자·숫자·-만 쓸 수 있고 첫 글자는 문자나 숫자여야 합니다</small>}
          <label>설명<input value={d.description} onChange={set("description")} /></label>
          <label>지침<textarea rows={8} value={d.body} onChange={set("body")} /></label>
          <label>반복 일정 (선택, cron)<input value={d.schedule ?? ""} onChange={set("schedule")} /></label>
          <div className="perm-actions">
            <button disabled={!valid} onClick={() => setPreview(true)}>미리보기</button>
            <button className="secondary" onClick={onClose}>닫기</button>
          </div>
        </>
      ) : (
        <>
          <pre className="perm-input">{`# ${d.name}\n${d.description}${d.schedule ? `\n일정: ${d.schedule}` : ""}\n\n${d.body}`}</pre>
          {saved && <small>{saved}</small>}
          <div className="perm-actions">
            <button onClick={() => saveSkill({ ...d, schedule: d.schedule || undefined })}>저장</button>
            <button className="secondary" onClick={() => setPreview(false)}>수정</button>
            <button className="secondary" onClick={onClose}>닫기</button>
          </div>
        </>
      )}
    </section>
  );
}
