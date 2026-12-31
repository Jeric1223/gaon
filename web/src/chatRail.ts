import type { ChatMessage } from "./store";

const LABEL_MAX = 80;

/** 보낸 말 눈금의 미리보기. n번째 값은 대화의 n번째 사용자 메시지다. */
export function railLabels(messages: ChatMessage[]): string[] {
  return messages.flatMap((m) => {
    if (m.role !== "user") return [];
    const text = m.text.replace(/\s+/g, " ").trim();
    if (!text) return [`[이미지 ${m.images?.length ?? 0}장]`];
    return [text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX)}…` : text];
  });
}
