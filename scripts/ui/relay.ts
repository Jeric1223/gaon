// 이어달리기: 시작 상자의 단계 구성, 단계 지도, 단계 대화 읽기 전용 보기, 넓은·좁은 배치, 단계의 권한·질문 카드. 모델은 부르지 않는다.
import { writeFileSync } from "node:fs";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const input = `document.querySelector('.composer > textarea')`;
const card = (stage: string) => `document.querySelector('.relay-card[data-stage="${stage}"]')`;
const open = (stage: string) => `${card(stage)}?.querySelector('.relay-open')`;
const state = (stage: string) => `${card(stage)}?.dataset.state`;
const box = (text: string) => `[...document.querySelectorAll('.goal-start label')].find((l) => l.textContent.includes('${text}'))?.querySelector('input')`;
const viewbar = `document.querySelector('.relay-viewbar')`;
const messages = `[...document.querySelectorAll('.messages')].find((m) => m.offsetParent)`;

/** GAON_UI_SHOT=폴더면 화면을 남긴다. */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.GAON_UI_SHOT;
  if (!dir) return;
  const { data } = (await page.send("Page.captureScreenshot", { format: "png" })) as { data: string };
  writeFileSync(`${dir}/${name}.png`, Buffer.from(data, "base64"));
}

async function width(page: Page, px: number): Promise<void> {
  await page.send("Emulation.setDeviceMetricsOverride", { width: px, height: 800, deviceScaleFactor: 1, mobile: false });
  await new Promise((r) => setTimeout(r, 200));
}

/** 카드들의 위치와, 지도가 대화 글과 겹치는지. */
const layout = (page: Page) =>
  page.eval<{ xs: number; ys: number; covers: boolean; text: number }>(`(() => {
    const cards = [...document.querySelectorAll('.relay-card')].map((c) => c.getBoundingClientRect());
    const map = document.querySelector('.relay-map').getBoundingClientRect();
    // 스크롤에 잘려 안 보이는 부분은 빼고 본다.
    const view = ${messages}.getBoundingClientRect();
    const msgs = [...${messages}.querySelectorAll('.msg')].map((m) => m.getBoundingClientRect()).map((r) => ({ left: r.left, right: r.right, top: Math.max(r.top, view.top), bottom: Math.min(r.bottom, view.bottom) })).filter((r) => r.bottom > r.top);
    return {
      xs: new Set(cards.map((r) => Math.round(r.left))).size,
      ys: new Set(cards.map((r) => Math.round(r.top))).size,
      covers: msgs.some((m) => m.left < map.right && m.right > map.left && m.top < map.bottom && m.bottom > map.top),
      text: Math.round(${messages}.getBoundingClientRect().width),
    };
  })()`);

export async function relayCheck(run: Run): Promise<void> {
  const page = await openApp(run, { serverEnv: { GAON_SMOKE_OPTIONS: "1" } });
  await page.waitFor(composer(0), "입력창", 20_000);
  await width(page, 1600);
  await page.click(input, "입력창");
  await page.type("/goal [[stream]] [[back]] 결제 화면 만들기");
  await page.enter();
  await page.waitFor(box("이어달리기"), "이어달리기 선택칸");
  expect(await page.eval<boolean>(`!${box("이어달리기")}.checked && !document.querySelector('.relay-stages')`), "기본은 꺼짐");
  await page.click(box("이어달리기"), "이어달리기 켜기");
  await page.waitFor(`document.querySelector('[aria-label="3단계 작업 모드"]')`, "단계 목록");
  expect(await page.eval<boolean>(`[1,2,3].map((n) => document.querySelector('[aria-label="' + n + '단계 이름"]').value + ':' + document.querySelector('[aria-label="' + n + '단계 작업 모드"]').value).join() === '계획:설계,구현:구현,검증:검증'`), "기본 단계는 계획→구현→검증");
  expect(await page.eval<boolean>(`${box("분업")}.disabled && document.querySelector('.relay-stages').textContent.includes('권한 모드')`), "분업과 함께 켤 수 없고 권한 모드를 보임");
  await page.click(`[...document.querySelectorAll('.goal-start button')].find((b) => b.textContent.trim() === '시작')`, "시작");

  await page.waitFor(`${state("계획")} === 'running'`, "첫 단계 진행 중", 10_000);
  expect(await page.eval<boolean>(`${state("구현")} === 'waiting' && ${card("계획")}.textContent.includes('진행 중') && ${open("구현")}.disabled`), "상태를 글로도 보이고 시작 전 단계는 누를 수 없음");
  expect(await page.eval<boolean>(`getComputedStyle(${card("계획")}.querySelector('.relay-state svg')).animationName === 'spin' && getComputedStyle(${card("구현")}.querySelector('.relay-state svg')).animationName === 'none'`), "진행 중인 단계만 동그라미가 돈다");
  await page.click(open("계획"), "계획 카드");
  expect(await page.eval<boolean>(`document.querySelectorAll('.goal-card').length === 1`), "목표 카드는 하나");
  await page.waitFor(`${viewbar}?.textContent.includes('읽기 전용') && !${input}?.offsetParent`, "읽기 전용 보기");
  const chars = `${messages}.textContent.length`;
  const before = await page.eval<number>(chars);
  await page.waitFor(`${chars} > ${before}`, "도는 단계의 답이 이어짐");
  expect(true, "카드를 누르면 그 단계 대화를 읽기 전용으로 실시간으로 보임");
  await shot(page, "relay-view");
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await page.waitFor(`!${viewbar} && ${input}?.offsetParent`, "Esc로 돌아오기");
  expect(true, "Esc로 원래 채팅");

  await page.waitFor(`document.querySelector('.goal-card')?.classList.contains('done')`, "완료", 35_000);
  expect(await page.eval<boolean>(`['계획','구현','검증'].every((n) => document.querySelector('.relay-card[data-stage="' + n + '"]').dataset.state === 'done')`), "모든 단계 완료");
  expect(await page.eval<boolean>(`${card("구현")}.textContent.includes('2회차') && !!document.querySelector('[aria-label="구현 1회차 보기"]')`), "되돌아간 단계의 회차를 표시");

  // 키보드: 카드에 초점을 두고 Enter.
  await page.eval(`${open("구현")}.focus()`);
  await page.enter();
  await page.waitFor(`${viewbar}?.textContent.includes('2회차')`, "Enter로 보기");
  await page.click(`document.querySelector('[aria-label="구현 1회차 보기"]')`, "지난 회차");
  await page.waitFor(`${viewbar}?.textContent.includes('1회차') && ${messages}.textContent.includes('조각 40')`, "지난 회차 대화");
  expect(true, "키보드로 고르고 지난 회차를 봄");
  await page.click(`[...${viewbar}.querySelectorAll('button')].find((b) => b.textContent.includes('원래 채팅으로'))`, "원래 채팅으로");
  await page.waitFor(`!${viewbar}`, "원래 채팅");
  expect(await page.eval<boolean>(`!${messages}?.textContent.includes('조각 40') && document.querySelectorAll('.relay-card').length === 3`), "원래 채팅에는 단계 대화가 섞이지 않음");

  await page.click(`document.querySelector('button.relay-baton[aria-label="검증 단계가 받은 바통"]')`, "바통");
  await page.waitFor(`document.querySelector('.relay-baton-text')?.textContent.includes('정한 것')`, "바통 전문");
  expect(true, "카드 사이의 바통 전문");
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await page.waitFor(`!document.querySelector('.relay-baton-text')`, "바통 닫기");

  await page.click(open("검증"), "검증 카드");
  await page.waitFor(`${messages}?.querySelector('.msg')`, "대화");
  await shot(page, "relay-wide");
  const wide = await layout(page);
  expect(await page.eval<boolean>(`[...document.querySelectorAll('.relay-card, .relay-open')].every((e) => e.scrollHeight <= e.clientHeight + 1)`), "카드 내용이 눌리지 않음");
  expect(wide.xs === 1 && wide.ys === 3 && !wide.covers, `넓으면 오른쪽에 세로로, 대화를 가리지 않음 ${JSON.stringify(wide)}`);
  await width(page, 1000);
  await shot(page, "relay-narrow");
  const narrow = await layout(page);
  expect(narrow.ys === 1 && narrow.xs === 3 && !narrow.covers, `좁으면 가로 한 줄 ${JSON.stringify(narrow)}`);

  // 단계의 권한·질문 요청은 원래 채팅에 단계 이름과 함께 그려진다.
  await width(page, 1600);
  await page.click(`${viewbar}.querySelector('button')`, "원래 채팅으로");
  await page.waitFor(`!${viewbar}`, "원래 채팅");
  await page.click(input, "입력창");
  await page.type("/goal [[ask]] 요청 확인");
  await page.enter();
  await page.waitFor(box("이어달리기"), "둘째 목표의 시작 상자");
  if (!(await page.eval<boolean>(`${box("이어달리기")}.checked`))) await page.click(box("이어달리기"), "이어달리기 켜기");
  await page.click(`[...document.querySelectorAll('.goal-start button')].find((b) => b.textContent.trim() === '시작')`, "시작");
  await page.waitFor(`${messages}?.querySelector('.perm-card:not(.question-card)')?.textContent.includes("'계획' 단계의 에이전트가") && ${messages}.querySelector('.q-stage')?.textContent.includes("'계획' 단계의 질문")`, "단계 이름이 붙은 권한·질문 카드", 10_000);
  await page.waitFor(`${state("계획")} === 'asking'`, "답 대기 카드");
  expect(await page.eval<boolean>(`!${viewbar} && !!${input}?.offsetParent && ${card("계획")}.textContent.includes('답 대기')`), "단계의 권한·질문 요청이 원래 채팅에 단계 이름과 함께 뜸");
  await shot(page, "relay-ask");
  await page.click(`document.querySelector('.goal-card [aria-label="중단"]')`, "중단");
  await page.waitFor(`!document.querySelector('.perm-card') && !document.querySelector('.q-stage') && ${state("계획")} === 'failed'`, "중단하면 요청이 사라짐");
  expect(true, "중단하면 단계의 요청도 거둠");
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}
