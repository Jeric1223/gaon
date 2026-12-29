// 도구 만들기: 한 문장 → 새 팩 승인 → 채팅 옆 칸에 열림 → 다시 켜도 남음. 임시 HOME만 쓴다.
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const button = (text: string) => `[...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(text)})`;
const dialog = `document.querySelector('[role="dialog"]:not([data-slot="popover-content"])')`;
const settled = `${dialog}?.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`;
const noDialog = `!document.querySelector('[role="dialog"]') && !document.querySelector('[data-slot="dialog-overlay"]')`;
const toolTab = `[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.includes('16진수 계산기'))`;
/** 도구 탭과 채팅 입력창이 서로 다른 칸에 보인다. */
const beside = `(() => {
  const bodies = [...document.querySelectorAll('.pane-body')];
  const tool = bodies.findIndex((b) => b.querySelector('iframe'));
  const chat = bodies.findIndex((b) => b.querySelector('textarea'));
  return tool !== -1 && chat !== -1 && tool !== chat;
})()`;

export async function toolsCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);

  await page.click(`document.querySelector('[aria-label="탭 추가"]')`, "+ 단추");
  const option = `[...document.querySelectorAll('[data-slot="popover-content"] [role="option"]')].find((o) => o.textContent.includes('도구 만들기'))`;
  await page.waitFor(option, "도구 만들기 항목");
  await page.click(option, "도구 만들기");
  await page.waitFor(`document.body.textContent.includes('어떤 도구를 만들까요?') && document.activeElement?.tagName === 'TEXTAREA'`, "도구 만들기 화면");
  await page.type("[[make-tool]] 16진수 계산기");
  await page.enter();

  await page.waitFor(`${dialog}?.textContent.includes('새 팩 추가 확인') && ${settled}`, "새 팩 확인 창");
  expect(!(await page.eval<boolean>(`!!${toolTab}`)), "승인 전에는 도구 탭이 없음");
  await page.click(button("승인하고 적용"), "승인");
  await page.waitFor(`${dialog}?.textContent.includes('새 스킬: hex') && ${settled}`, "새 스킬 알림");
  await page.click(button("확인"), "확인");
  await page.waitFor(`${noDialog} && ${beside}`, "채팅 옆 칸에 도구가 열림");
  expect(await page.eval<boolean>(`document.body.textContent.includes('도구를 만들어 줘')`), "만들던 채팅이 닫히지 않음");

  await page.reload();
  await page.waitFor(`${composer(0)} || ${composer(1)}`, "다시 연 화면", 20_000);
  await page.waitFor(`${beside} && !!${toolTab}`, "다시 켜도 도구 탭이 옆 칸에 남음");
  expect(true, "도구 만들기 → 승인 → 옆 칸 → 다시 열기");
}
