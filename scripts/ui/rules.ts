// "나를 배우는 비서": 목표 카드의 규칙 제안, 질문의 "다음에도 이렇게", 설정 > 비서의 규칙 목록. 모델은 부르지 않는다.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const card = `document.querySelector('.goal-card')`;
const offer = `document.querySelector('.goal-offer')`;
const button = (text: string) => `[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(text)})`;
const rows = `document.querySelector('[data-rules]')`;

/** GAON_UI_SHOT=폴더면 화면을 남긴다. */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.GAON_UI_SHOT;
  if (!dir) return;
  const { data } = (await page.send("Page.captureScreenshot", { format: "png" })) as { data: string };
  writeFileSync(`${dir}/${name}.png`, Buffer.from(data, "base64"));
}

async function start(page: Page, text: string): Promise<void> {
  await page.click(composer(0), "입력창");
  await page.type(`/goal ${text}`);
  await page.enter();
  await page.waitFor(`document.querySelector('.goal-start')`, "설정 상자");
  await page.click(`[...document.querySelectorAll('.goal-start button')].find((b) => b.textContent.trim().startsWith('시작'))`, "시작");
}

async function chiefSettings(page: Page): Promise<void> {
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: ",", code: "Comma", windowsVirtualKeyCode: 188, modifiers: 4 });
  await page.waitFor(`[...document.querySelectorAll('nav button')].some((b) => b.textContent.trim() === '비서')`, "설정");
  await page.click(`[...document.querySelectorAll('nav button')].find((b) => b.textContent.trim() === '비서')`, "비서 설정");
}

export async function rulesCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);

  await start(page, "[[repeat]] 테스트 돌리기");
  for (let i = 1; i <= 3; i++) {
    await page.waitFor(`document.querySelector('.perm-card') && !${offer}`, `${i}번째 권한 카드`, 10_000);
    await page.click(`[...document.querySelectorAll('.perm-card button')].find((b) => b.textContent.trim() === '이번 한 번 허용')`, "허용");
    await page.waitFor(`document.querySelectorAll('.perm-card').length === 0 || ${i} < 3`, "답");
  }
  await page.waitFor(`${offer}?.textContent.includes('늘 허용할까요?') && ${offer}.querySelector('code').textContent === 'bun test'`, "제안");
  expect(true, "같은 답을 3번 하면 명령 전문과 함께 제안");
  await shot(page, "rules-offer");
  await page.click(button("늘 허용"), "늘 허용");
  await page.waitFor(`!${offer}`, "제안 닫힘");

  await start(page, "[[repeat]] 다시 돌리기");
  await page.waitFor(`${card}?.textContent.includes('다시 돌리기') && ${card}.classList.contains('done')`, "완료", 10_000);
  await page.click(button("진행 상황"), "펼치기");
  await page.waitFor(`document.querySelector('.goal-timeline')?.textContent.includes('규칙으로 허용: Bash bun test')`, "타임라인");
  expect(await page.eval<boolean>(`!document.querySelector('.perm-card')`), "규칙으로 답해 카드 없이 끝나고 타임라인에 남음");

  await start(page, "[[ask]] 결제 수단 고르기");
  await page.waitFor(`${card}?.querySelector('[aria-label="비서 질문에 답하기"]')`, "질문", 10_000);
  await page.click(`${card}.querySelector('.goal-keep input')`, "다음에도 이렇게");
  await page.click(`${card}.querySelector('[aria-label="비서 질문에 답하기"]')`, "답 칸");
  await page.type("카드만");
  await page.waitFor(`${card}.querySelector('[aria-label="저장할 규칙"]').value === '질문: 카드 결제도 넣을까요?\\n답: 카드만'`, "규칙 글");
  await page.eval(`${card}.querySelector('[aria-label="저장할 규칙"]').select()`);
  await page.type("결제 수단은 카드만 넣는다");
  await shot(page, "rules-answer");
  await page.click(`[...${card}.querySelectorAll('button')].find((b) => b.textContent.trim() === '답하기')`, "답하기");
  await page.waitFor(`${card}.classList.contains('done')`, "답한 뒤 완료", 10_000);
  expect(true, "규칙 글을 보이고 고쳐서 답함");

  await chiefSettings(page);
  await page.waitFor(`${rows}?.textContent.includes('결제 수단은 카드만 넣는다') && ${rows}.textContent.includes('bun test')`, "규칙 목록");
  expect(true, "설정 > 비서에 프로젝트별 규칙");
  await shot(page, "rules-settings");
  const toggle = `document.querySelector('[aria-label="bun test 켜기"]')`;
  await page.click(toggle, "끄기");
  await page.waitFor(`!${toggle}.checked`, "꺼짐");
  await page.click(button("결제 수단은 카드만 넣는다 지우기"), "지우기");
  await page.waitFor(`!${rows}.textContent.includes('결제 수단')`, "지움");
  expect(true, "규칙을 끄고 지움");

  writeFileSync(path.join(run.dir, "home", ".gaon", "goal-rules.json"), "{ 깨짐");
  await page.click(button("앱으로 돌아가기"), "돌아가기");
  await chiefSettings(page);
  await page.waitFor(`[...document.querySelectorAll('[role="alert"]')].some((a) => a.textContent.includes('규칙 파일을 읽지 못했습니다'))`, "깨진 파일 알림");
  expect(true, "깨진 규칙 파일을 알림");
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}
