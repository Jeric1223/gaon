// "AI에게 맡기기": 업무 앱 화면에서 사용자가 고른 것만 옮기는 모양. 주소의 비밀일 수 있는 부분은 여기서 가린다.
import { maskText, maskUrl } from "./inspect";

export const TEXT_MAX = 20_000;
export const LINKS_MAX = 50;

/** 페이지에서 읽은 그대로. */
export interface RawHandoff {
  text: string;
  links: string[];
  cut: boolean;
  canWiden: boolean;
}
export interface Handoff {
  text: string;
  links: string[];
  /** 가린 페이지 주소. */
  url: string;
  /** 같은 페이지인지 알아보는 값. 주소 자체는 담지 않는다. */
  pageKey: string;
  /** 고른 시각(ISO). */
  at: string;
  cut: boolean;
  canWiden: boolean;
}
export type HandoffReply = { ok: true; item: Handoff } | { ok: false; cancelled?: true; reason?: string };

export function buildHandoff(url: string, pageKey: string, at: Date, raw: RawHandoff): Handoff {
  // 가린 뒤에 자른다. 먼저 자르면 잘린 주소의 앞부분이 가려지지 않은 채 남을 수 있다.
  const full = maskText(raw.text);
  return {
    text: full.slice(0, TEXT_MAX),
    links: raw.links.slice(0, LINKS_MAX).map(maskUrl),
    url: maskUrl(url),
    pageKey,
    at: at.toISOString(),
    cut: raw.cut || full.length > TEXT_MAX,
    canWiden: raw.canWiden,
  };
}
