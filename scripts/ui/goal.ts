// 목표 카드: 접어도 상태·지시 수가 보이고, 펼치면 진행 타임라인이 보이며, + 로 덧붙인 일이 남는다. 모델은 부르지 않는다.
import { writeFileSync } from "node:fs";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const card = `document.querySelector('.goal-card')`;

async function start(page: Page, text: string): Promise<void> {
  await page.click(composer(0), "입력창");
  await page.type(`/goal ${text}`);
  await page.enter();
  await page.waitFor(`document.querySelector('.goal-start')`, "설정 상자");
  await page.click(`[...document.querySelectorAll('.goal-start button')].find((b) => b.textContent.trim().startsWith('시작'))`, "시작");
}

/** GAON_UI_SHOT=폴더면 화면을 남긴다. */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.GAON_UI_SHOT;
  if (!dir) return;
  const { data } = (await page.send("Page.captureScreenshot", { format: "png" })) as { data: string };
  writeFileSync(`${dir}/${name}.png`, Buffer.from(data, "base64"));
}

export async function goalCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await start(page, "[[more]] 결제 화면을 만들고 환불 흐름까지 확인하기");
  await page.waitFor(`${card}?.classList.contains('done')`, "완료", 20_000);
  expect(await page.eval<boolean>(`${card}.querySelector('.goal-meta').textContent.includes('지시 2/30') && !${card}.querySelector('.goal-detail')`), "접은 카드에 지시 수가 보이고 일지는 접혀 있음");
  await page.click(`document.querySelector('[aria-label="진행 상황"]')`, "펼치기");
  await page.waitFor(`document.querySelectorAll('.goal-timeline li').length === 3`, "타임라인");
  expect(await page.eval<boolean>(`[...document.querySelectorAll('.goal-timeline .goal-step')].map((s) => s.textContent).join() === '완료 판단,지시,지시'`), "최근 것부터 한글 라벨로 보임");
  expect(await page.eval<boolean>(`[...document.querySelectorAll('.goal-detail h3')].map((h) => h.firstChild.textContent.trim()).join() === '진행,목표'`), "진행이 목표 원문보다 위에 있음");
  await shot(page, "goal-done");

  // 목표 버튼: 쓰던 글을 상자로 가져가고, 다듬은 뒤 되돌릴 수 있다. 시작은 누르지 않는다.
  const box = `document.querySelector('.goal-start textarea')`;
  const button = (label: string) => `[...document.querySelectorAll('.goal-start button')].find((b) => b.textContent.trim() === '${label}')`;
  // 상자에도 textarea가 있어 입력창은 .composer 바로 아래 것으로 집는다.
  const input = `document.querySelector('.composer > textarea')`;
  await page.click(input, "입력창");
  await page.type("환불 흐름 확인");
  await page.click(`document.querySelector('[aria-label="목표 모드"]')`, "목표 버튼");
  await page.waitFor(`${box}?.value === '환불 흐름 확인' && ${input}.value === ''`, "쓰던 글이 상자로");
  await page.click(button("AI로 다듬기"), "다듬기");
  await page.waitFor(`${box}.value.endsWith('(다듬음)')`, "다듬은 글");
  expect(await page.eval<boolean>(`(() => { const s = document.querySelector('.goal-start'); return s.textContent.includes('추천: 이어달리기 · 점검용 이유') && !s.querySelector('textarea').value.includes('<<run') && [...s.querySelectorAll('label')].find((l) => l.textContent.includes('이어달리기:')).querySelector('input').checked === false; })()`), "추천을 보이되 체크는 사람이 하고 글에는 표시가 없음");
  await shot(page, "goal-refined");
  expect(await page.eval<boolean>(`(() => { const b = document.querySelector('.goal-start'); b.scrollTop = b.scrollHeight; const s = ${button("시작")}.getBoundingClientRect(); return s.bottom <= innerHeight; })()`), "상자를 내리면 시작 단추가 창 안에 있음");
  await shot(page, "goal-scrolled");
  await page.click(button("원문으로 되돌리기"), "되돌리기");
  await page.waitFor(`${box}.value === '환불 흐름 확인'`, "원문");
  await page.click(button("취소"), "취소");
  await page.waitFor(`!document.querySelector('.goal-start')`, "상자 닫힘");

  await start(page, "[[ask]] 결제 수단 고르기");
  await page.waitFor(`${card}?.classList.contains('waiting-user')`, "답 대기", 20_000);
  await page.click(`document.querySelector('[aria-label="목표에 추가"]')`, "+ 단추");
  await page.click(`document.querySelector('[aria-label="목표에 추가할 일"]')`, "추가 칸");
  await page.type("환불 버튼도 넣어 주세요");
  await page.enter();
  await page.waitFor(`document.querySelector('.goal-added li')?.textContent === '환불 버튼도 넣어 주세요'`, "추가분");
  expect(await page.eval<boolean>(`${card}.classList.contains('waiting-user') && ${card}.querySelector('.goal-meta').textContent.includes('추가 1건')`), "덧붙여도 상태는 그대로이고 건수가 보임");
  await shot(page, "goal-waiting");
}
