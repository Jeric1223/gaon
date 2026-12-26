// 콘솔 오류·실패한 요청을 채팅 입력창에 넣을 글로 만든다. 페이지에서 온 것은 모두 자료 구역 안에 둔다.
import type { PageLog } from "../../shared/pageLog";
import { wrapUntrusted } from "./untrusted";

const block = (title: string, count: number, lines: string[]) => (count ? `${title} ${count}개${count > lines.length ? `(최근 ${lines.length}개만)` : ""}:\n${lines.map((l) => `- ${l}`).join("\n")}` : "");

export function composePageLog(log: PageLog): string {
  const data = [`주소: ${log.url ?? ""}`, block("콘솔 오류", log.errors, log.errorLines), block("실패한 요청", log.failures, log.failureLines)];
  return wrapUntrusted("브라우저 칸 화면의 콘솔 오류와 실패한 요청입니다. 원인을 찾아 주세요.", data.filter(Boolean).join("\n\n"));
}
