// 초점이 있는 곳을 보고 확대·축소할 대상을 정한다. 터미널이나 채팅(대화·입력창)이 아니면 앱 전체 몫이다.
import { useTerminals } from "./terminal/store";
import { CHAT_ZOOM, useZoom, type ZoomDir } from "./zoom";

/** 초점이 있는 터미널·채팅 하나를 바꾸고 true. 대상이 없으면 아무것도 안 하고 false. */
export function zoomFocused(dir: ZoomDir): boolean {
  const el = document.activeElement?.closest<HTMLElement>("[data-zoom-term], [data-zoom-chat]");
  if (!el) return false;
  const term = el.dataset.zoomTerm;
  if (term !== undefined) useZoom.getState().zoom("term", term, dir, useTerminals.getState().profile?.fontSize ?? 12);
  else useZoom.getState().zoom("chat", el.dataset.zoomChat!, dir, CHAT_ZOOM.base);
  return true;
}

const CODES: Record<string, ZoomDir> = { Equal: "in", NumpadAdd: "in", Minus: "out", NumpadSubtract: "out", Digit0: "reset", Numpad0: "reset" };

/**
 * 데스크톱 앱은 메인이 메뉴와 단축키를 받아 넘긴다(desktop/zoom.ts, 그때 키는 여기까지 오지 않는다).
 * 브라우저에서는 여기서 키를 받고, 대상이 없으면 브라우저의 확대에 맡긴다.
 */
export function bindZoom(): void {
  window.gaon?.onZoom?.(zoomFocused);
  window.addEventListener(
    "keydown",
    (e) => {
      const dir = CODES[e.code];
      if (dir && e.metaKey && !e.ctrlKey && !e.altKey && zoomFocused(dir)) e.preventDefault();
    },
    true,
  );
}
