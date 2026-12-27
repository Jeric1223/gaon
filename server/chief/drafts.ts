// 목표 초안: 모델이 낸 것과 카드에서 온 것을 같은 규칙으로 확인한다. 여기를 지난 글은 화면에 보이는 그대로 실행된다.
import type { GoalDraftContent, Project } from "../../shared/protocol";

export const MAX_GOAL_TEXT = 4000;
export const MAX_VERIFY = 500;
export const MAX_STEPS = 100;
const DEFAULT_STEPS = 30;
// 보이지 않거나 글 순서를 뒤집는 글자가 있으면 확인한 글과 실행되는 글이 달라 보일 수 있다.
const HIDDEN = /(?![\n\t])[\p{Cc}\p{Cf}\u2028\u2029]/u;

function words(v: unknown, what: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${what}을 적어 주세요`);
  if (v.length > max) throw new Error(`${what}은 ${max}자까지입니다`);
  if (HIDDEN.test(v)) throw new Error(`${what}에 보이지 않는 글자가 있습니다`);
  return v.trim();
}

/** projectId는 글자인지만 본다. 목록에 있는지는 부르는 쪽이 ProjectStore.resolve로 확인한다. */
export function draftContent(raw: unknown): GoalDraftContent {
  const c = (raw ?? {}) as Partial<Record<keyof GoalDraftContent, unknown>>;
  if (typeof c.projectId !== "string" || !c.projectId) throw new Error("프로젝트를 골라 주세요");
  const verify = c.verify === undefined || (typeof c.verify === "string" && !c.verify.trim()) ? undefined : words(c.verify, "완료 검사 명령", MAX_VERIFY);
  const { maxUsd, maxSteps = DEFAULT_STEPS, autonomy = "ask-user" } = c;
  if (maxUsd !== undefined && !(typeof maxUsd === "number" && maxUsd > 0 && maxUsd <= 10_000)) throw new Error("비용 상한은 0보다 크고 $10000 이하여야 합니다");
  if (!(Number.isInteger(maxSteps) && (maxSteps as number) >= 1 && (maxSteps as number) <= MAX_STEPS)) throw new Error(`지시 상한은 1~${MAX_STEPS}입니다`);
  if (autonomy !== "ask-user" && autonomy !== "auto") throw new Error("알 수 없는 권한 방식입니다");
  if (c.worktree !== undefined && typeof c.worktree !== "boolean") throw new Error("worktree 여부가 올바르지 않습니다");
  return {
    projectId: c.projectId,
    text: words(c.text, "목표", MAX_GOAL_TEXT),
    ...(verify ? { verify } : {}),
    ...(maxUsd !== undefined ? { maxUsd: maxUsd as number } : {}),
    maxSteps: maxSteps as number,
    autonomy,
    ...(c.worktree ? { worktree: true as const } : {}),
  };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const mentions = (text: string, name: string) => new RegExp(`(?<![a-z0-9_-])${escape(name)}(?![a-z0-9_-])`, "i").test(text);

/**
 * 어느 프로젝트인지 분명한가. 모델의 짐작이 아니라 사용자의 마지막 말로 정한다:
 * 프로젝트가 하나뿐이거나, 말에 나온 프로젝트 이름이 하나이고 그것이 모델이 고른 것일 때만.
 */
export function clearProject(said: string, projects: Project[], proposed: string): string | undefined {
  if (projects.length === 1) return projects[0]!.id === proposed ? proposed : undefined;
  const named = projects.filter((p) => mentions(said, p.name));
  return named.length === 1 && named[0]!.id === proposed ? proposed : undefined;
}
