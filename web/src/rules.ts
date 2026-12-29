import type { RuleSubject } from "../../shared/protocol";

/** 규칙·제안이 무엇에 걸리는지. 명령은 사용자가 확인하므로 줄이지 않는다. */
export const ruleTarget = (s: RuleSubject) => (s.command !== undefined ? s.command : `${s.tool} · ${s.dir === "." ? "프로젝트 맨 위 폴더" : `${s.dir}/`}`);
/** 저장할 답변 규칙의 처음 글. */
export const answerRule = (question: string, answer: string, max: number) => `질문: ${question}\n답: ${answer}`.slice(0, max);
