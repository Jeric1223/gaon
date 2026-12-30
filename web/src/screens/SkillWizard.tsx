import { useState } from "react";
import type { SkillDraft } from "../../../shared/maker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useStore } from "../store";

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <Label className="flex flex-col items-stretch gap-1.5 text-xs font-medium text-muted-foreground">{label}{children}</Label>;
}

/** 입력 → 미리보기 → 저장. 에이전트 제안을 수락하면 initial로 미리 채워진다. */
export function SkillWizard({ initial, onClose }: { initial?: SkillDraft; onClose: () => void }) {
  const { saveSkill, saved } = useStore();
  const [d, setD] = useState<SkillDraft>(initial ?? { name: "", description: "", body: "" });
  const [preview, setPreview] = useState(false);
  const [shared, setShared] = useState(false);
  const valid = NAME_RE.test(d.name) && d.description.trim() !== "" && d.body.trim() !== "";
  const set = (k: keyof SkillDraft) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });
  return (
    <section className="step wizard">
      <h2 className="text-lg font-semibold tracking-tight">스킬 만들기</h2>
      {!preview ? (
        <>
          <div className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            어디에서 쓸까요
            <div role="radiogroup" aria-label="스킬 범위" className="inline-flex w-fit rounded-lg bg-muted p-0.5">
              {([[false, "이 프로젝트만"], [true, "모든 곳"]] as const).map(([v, label]) => (
                <Button key={label} type="button" role="radio" aria-checked={shared === v} size="sm" variant={shared === v ? "secondary" : "ghost"} onClick={() => setShared(v)}>{label}</Button>
              ))}
            </div>
          </div>
          <Field label="이름 (영문 소문자·숫자·-)">
            <Input value={d.name} aria-invalid={d.name !== "" && !NAME_RE.test(d.name)} onChange={set("name")} />
          </Field>
          {d.name !== "" && !NAME_RE.test(d.name) && <small className="-mt-2 text-destructive">영문 소문자·숫자·-만 쓸 수 있고 첫 글자는 문자나 숫자여야 합니다</small>}
          <Field label="설명"><Input value={d.description} onChange={set("description")} /></Field>
          <Field label="지침"><Textarea rows={8} value={d.body} onChange={set("body")} /></Field>
          {!shared && <Field label="반복 일정 (선택, cron)"><Input value={d.schedule ?? ""} onChange={set("schedule")} /></Field>}
          <div className="perm-actions">
            <Button disabled={!valid} onClick={() => setPreview(true)}>미리보기</Button>
            <Button variant="outline" onClick={onClose}>닫기</Button>
          </div>
        </>
      ) : (
        <>
          <pre className="perm-input">{`# ${d.name}${shared ? " (모든 곳)" : ""}\n${d.description}${!shared && d.schedule ? `\n일정: ${d.schedule}` : ""}\n\n${d.body}`}</pre>
          {saved && <small>{saved}</small>}
          <div className="perm-actions">
            <Button onClick={() => saveSkill({ ...d, schedule: (!shared && d.schedule) || undefined }, shared ? "shared" : undefined)}>저장</Button>
            <Button variant="outline" onClick={() => setPreview(false)}>수정</Button>
            <Button variant="outline" onClick={onClose}>닫기</Button>
          </div>
        </>
      )}
    </section>
  );
}
