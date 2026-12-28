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
  await shot(page, "goal-done");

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
