import type { ChatImage } from "../../shared/protocol";
import type { Attachment } from "./attach";

/** 채팅의 Esc 두 번 중단. 첫 번째 뒤 이 시간 안에 다시 눌러야 멈춘다. */
export const ESC_WINDOW_MS = 1000;

export interface EscKey {
  key: string;
  isComposing: boolean;
  /** 메뉴·찾기·대화 상자가 자기 몫으로 쓴 Esc. */
  defaultPrevented: boolean;
  repeat: boolean;
}

/**
 * armedAt은 첫 번째 Esc를 누른 때(없으면 0). "arm"은 한 번 더 기다리고, "stop"은 중단한다.
 * null은 세지 않는 키다.
 */
export function escStop(e: EscKey, armedAt: number, now: number): "arm" | "stop" | null {
  if (e.key !== "Escape" || e.isComposing || e.defaultPrevented || e.repeat) return null;
  return armedAt && now - armedAt <= ESC_WINDOW_MS ? "stop" : "arm";
}

/**
 * ↑로 꺼낼 대기 메시지: 가장 최근에 넣은 것. 이미지는 첨부로 되살린다(텍스트 파일은 이미 본문에 들어 있다).
 * 대기열이 없으면 null.
 */
export function takeQueued(queue: { text: string; images?: ChatImage[] }[]): { index: number; text: string; attachments: Attachment[] } | null {
  const last = queue.at(-1);
  if (!last) return null;
  return {
    index: queue.length - 1,
    text: last.text,
    attachments: (last.images ?? []).map((img, i) => ({ kind: "image", name: `이미지 ${i + 1}`, ...img })),
  };
}
