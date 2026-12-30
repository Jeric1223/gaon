import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { Goal } from "../../../shared/protocol";
import { answerRule } from "../rules";

/** 서버(rules.ts)의 상한과 같다. */
const MAX_RULE_TEXT = 1000;

/** 목표의 질문과 답 칸. 채팅 위의 목표 카드와 "답할 것" 패널이 같이 쓴다. */
export function GoalAsk({ goal, onReply }: { goal: Goal; onReply(goalId: string, text: string, rule?: string): void }) {
  // 믿지 않는 worktree의 답은 규칙으로 저장하지 않는다(서버도 거절한다).
  const learn = !goal.untrusted;
  const [answer, setAnswer] = useState("");
  const [keep, setKeep] = useState(false);
  /** 고친 규칙 글. 고치기 전에는 질문과 답을 따라간다. */
  const [ruleText, setRuleText] = useState<string | null>(null);
  const question = goal.question!;
  return (
    <>
      <p>{question}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!answer.trim()) return;
          const rule = learn && keep ? (ruleText ?? answerRule(question, answer.trim(), MAX_RULE_TEXT)).trim() : "";
          onReply(goal.id, answer.trim(), rule || undefined);
          setAnswer("");
          setKeep(false);
          setRuleText(null);
        }}
      >
        <input aria-label="비서 질문에 답하기" value={answer} onChange={(e) => setAnswer(e.target.value)} />
        <Button type="submit" size="xs" disabled={!answer.trim()}>답하기</Button>
      </form>
      {learn && (
        <label className="goal-keep">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> 다음에도 이렇게
        </label>
      )}
      {learn && keep && (
        <textarea aria-label="저장할 규칙" rows={3} maxLength={MAX_RULE_TEXT} value={ruleText ?? answerRule(question, answer.trim(), MAX_RULE_TEXT)} onChange={(e) => setRuleText(e.target.value)} />
      )}
    </>
  );
}
