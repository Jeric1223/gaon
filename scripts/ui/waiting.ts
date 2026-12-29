// 위로 올려 읽는 중에 온 질문·권한 카드를 버튼으로 알리고 그리로 옮긴다.
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect, idle, pane, say } from "./common";

const list = `${pane(0)}.querySelector('.messages')`;
const button = (text: string) => `[...${pane(0)}.querySelectorAll('button')].find((b) => b.textContent.includes('${text}'))`;
const waiting = button("답을 기다리는 요청");
const bottom = button("맨 아래로");
const card = `${list}.querySelector('[data-request]')`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const top = (page: Page) => page.eval<number>(`Math.round(${list}.scrollTop)`);
/** 휠 스크롤이 멎은 뒤에 다음 일을 한다. 도는 중에 누르면 남은 스크롤이 옮긴 자리를 덮는다. */
async function scrollUp(page: Page, by: number): Promise<void> {
  await page.wheel(list, -by);
  await sleep(300);
}
/** 첫 카드의 윗부분이 대화 상자 안에 있는지. */
const seen = (page: Page) =>
  page.eval<boolean>(`(() => { const c = ${card}.getBoundingClientRect(), v = ${list}.getBoundingClientRect(); return c.top >= v.top - 1 && c.top < v.bottom; })()`);

export async function waitingCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, "[[long]] 긴 답");
  await page.waitFor(`${idle(0)} && ${list}.scrollHeight > ${list}.clientHeight * 2`, "긴 답");

  await say(page, 0, "[[ask]] 물어봐");
  await scrollUp(page, 600);
  const reading = await top(page);
  await page.waitFor(`${list}.querySelectorAll('[data-request]').length === 2`, "권한 카드와 질문 카드");
  await page.waitFor(waiting, "답 대기 버튼");
  expect((await page.eval<string>(`${waiting}.textContent`)) === "답을 기다리는 요청 2개" && !(await page.eval<boolean>(`!!${bottom}`)), "화면 밖의 요청 수를 알리고 맨 아래로를 대신함");
  expect((await top(page)) === reading, "새 요청이 와도 읽던 위치는 그대로");
  expect(await page.eval<boolean>(`${card}.querySelector('.perm-summary').textContent === 'rm -rf build'`), "설명이 있는 Bash도 권한 카드는 실제 명령을 보임");

  await page.click(waiting, "답 대기 버튼");
  await page.waitFor(`!${waiting}`, "카드가 보이면 원래 버튼");
  await sleep(200);
  expect(await seen(page), "누르면 첫 카드로 옮김");

  await scrollUp(page, 900);
  await page.waitFor(waiting, "다시 화면 밖");
  expect(true, "카드를 벗어나면 다시 알림");

  // 확대한 채팅에서도 같은 카드로 간다.
  await page.click(composer(0), "입력창");
  for (let i = 0; i < 3; i++)
    for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "=", code: "Equal", windowsVirtualKeyCode: 187, modifiers: 4 });
  await page.waitFor(`Number(${list}.style.zoom) > 1`, "확대");
  await scrollUp(page, 900);
  await page.click(waiting, "확대 뒤 답 대기 버튼");
  await sleep(300);
  expect(await seen(page), "확대해도 첫 카드로 옮김");

  // 화면 밖에서 요청이 끝나면 원래 버튼.
  await scrollUp(page, 900);
  await page.waitFor(waiting, "끝내기 전 화면 밖");
  await page.eval(`[...${card}.querySelectorAll('button')].find((b) => b.textContent === '거부').click()`);
  await page.waitFor(`${list}.querySelectorAll('[data-request]').length === 1`, "권한 답함");
  await page.waitFor(`${waiting}?.textContent === '답을 기다리는 요청 1개' || ${bottom}`, "남은 요청");
  await page.eval(`[...${card}.querySelectorAll('button')].find((b) => b.textContent === '건너뛰기').click()`);
  await page.waitFor(`!${card} && !${waiting} && ${bottom}`, "요청이 끝나면 맨 아래로");
  expect(true, "요청이 끝나면 원래 버튼");
}
