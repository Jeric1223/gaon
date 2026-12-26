// 브라우저 칸에서 고른 요소를 채팅 입력창에 넣을 글로 만든다. 페이지에서 온 것은 모두 자료 구역 안에 둔다.
import type { PickedElement } from "../../shared/inspect";
import { wrapUntrusted } from "./untrusted";

export function composePicked(e: PickedElement): string {
  const styles = e.styles.map(([k, v]) => `  ${k}: ${v}`).join("\n");
  return wrapUntrusted("브라우저 칸에서 고른 화면 요소입니다.", [`주소: ${e.url}`, `선택자: ${e.selector}`, `주요 스타일:\n${styles}`, `HTML:\n${e.html}`].join("\n"));
}
