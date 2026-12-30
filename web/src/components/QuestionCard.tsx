import { useId, useState } from "react";
import { joinAnswer, type Question } from "../tools";

/** 에이전트의 질문(AskUserQuestion). 질문마다 선택지를 고르거나 직접 입력해 답한다. */
export function QuestionCard({ questions, stage, why, onAnswer }: { questions: Question[]; stage?: string; why?: string; onAnswer: (answers: Record<string, string> | null) => void }) {
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []));
  // 같은 질문 카드가 채팅과 "답할 것"에 함께 있어도 라디오 묶음이 섞이지 않게 한다.
  const id = useId();
  const [typed, setTyped] = useState<string[]>(() => questions.map(() => ""));
  const answers = questions.map((q, i) => joinAnswer(picked[i]!, typed[i]!));
  const toggle = (i: number, label: string, multi?: boolean) =>
    setPicked((p) => p.map((xs, j) => (j !== i ? xs : multi ? (xs.includes(label) ? xs.filter((x) => x !== label) : [...xs, label]) : [label])));
  return (
    <div className="perm-card question-card" data-request role="group" aria-label="에이전트 질문">
      {stage && <p className="q-stage">'{stage}' 단계의 질문</p>}
      {why && <p className="q-stage">나에게 온 이유: {why}</p>}
      {questions.map((q, i) => (
        <fieldset key={i}>
          <legend>
            {q.header && <span className="q-header">{q.header}</span>}
            {q.question}
          </legend>
          {q.options.map((o) => (
            <label key={o.label} className="q-option">
              <input
                type={q.multiSelect ? "checkbox" : "radio"}
                name={`${id}q${i}`}
                checked={picked[i]!.includes(o.label)}
                onChange={() => toggle(i, o.label, q.multiSelect)}
              />
              <span>
                {o.label}
                {o.description && <small>{o.description}</small>}
              </span>
            </label>
          ))}
          <input
            className="q-typed"
            placeholder="직접 입력"
            value={typed[i]}
            onChange={(e) => setTyped((t) => t.map((x, j) => (j === i ? e.target.value : x)))}
          />
        </fieldset>
      ))}
      <div className="perm-actions">
        <button disabled={answers.some((a) => !a)} onClick={() => onAnswer(Object.fromEntries(questions.map((q, i) => [q.question, answers[i]!])))}>
          답하기
        </button>
        <button className="secondary" onClick={() => onAnswer(null)}>건너뛰기</button>
      </div>
    </div>
  );
}
