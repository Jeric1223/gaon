// 추론 강도: 지금 모델을 찾는 규칙과 빈 입력창의 ⇧↑/⇧↓.
import type { ChatSettings, ModelOption } from "../../shared/protocol";

/** 채팅이 지금 쓰는 모델. Claude는 "default" 모델을 목록에 싣는다. 없으면(Codex) 빈 값이 하네스 기본 모델. */
export function currentModel(models: ModelOption[], settings: ChatSettings): { id: string; model: ModelOption | undefined } {
  const id = settings.model ?? (models.some((m) => m.id === "default") ? "default" : "");
  return { id, model: models.find((m) => m.id === id) };
}

/** 강도를 바꾸는 키면 방향(1은 올리기). 글이 있으면(/ · @ 메뉴도 글이 있어야 열린다) 글자 선택에 양보한다. */
export function effortKey(e: { key: string; shiftKey: boolean; altKey: boolean; metaKey: boolean; ctrlKey: boolean; isComposing: boolean }, text: string): 1 | -1 | null {
  if (text !== "" || !e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return null;
  return e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : null;
}

/** 한 단계 옮긴 강도. 바꿀 것이 없으면(강도 없는 모델, 양 끝) null. efforts는 낮은 것부터 온다. */
export function stepEffort(model: ModelOption | undefined, effort: string | undefined, dir: 1 | -1): string | null {
  const efforts = model?.efforts ?? [];
  const at = efforts.indexOf(effort ?? model?.defaultEffort ?? "");
  // 시작할 단계를 모르면 올리기만 첫 단계를 고른다.
  if (at < 0) return dir === 1 ? (efforts[0] ?? null) : null;
  return efforts[at + dir] ?? null;
}
