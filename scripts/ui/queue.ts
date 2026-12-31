// 대기열(↑로 꺼내기, 바로 보내기), Esc 두 번 중단, 보낸 말 눈금.
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect, idle, pane, say } from "./common";

const list = `${pane(0)}.querySelector('.messages')`;
const ticks = `${pane(0)}.querySelectorAll('.chat-rail button')`;
const queued = `[...${pane(0)}.querySelectorAll('.queue li span')].map((s) => s.textContent).join()`;
const sentTexts = `[...${pane(0)}.querySelectorAll('.msg.user')].map((m) => m.firstChild.textContent)`;
const streaming = `!!${pane(0)}.querySelector('[aria-label="중단"]')`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function press(page: Page, key: string, vk: number): Promise<void> {
  for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: vk });
}
const esc = (page: Page) => press(page, "Escape", 27);
async function type(page: Page, text: string): Promise<void> {
  await page.type(text);
  await page.enter();
}

export async function queueCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, "[[long]] 긴 답");
  await page.waitFor(idle(0), "긴 답 끝");
  expect((await page.eval<number>(`${ticks}.length`)) === 0, "보낸 말이 하나면 눈금이 없음");
  await say(page, 0, "둘째 말");
  await page.waitFor(`${idle(0)} && ${ticks}.length === 2`, "눈금 2개");
  expect(
    await page.eval<boolean>(`(() => { const rail = ${ticks}[0].getBoundingClientRect(); return [...${list}.querySelectorAll('.msg')].every((m) => m.getBoundingClientRect().right <= rail.left); })()`),
    "눈금이 글과 겹치지 않음",
  );
  await page.click(`${ticks}[0]`, "첫 눈금");
  await page.waitFor(`(() => { const top = ${list}.querySelector('.msg.user').getBoundingClientRect().top - ${list}.getBoundingClientRect().top; return top >= 0 && top < 40; })()`, "첫 메시지로 이동");
  expect(await page.eval<boolean>(`[...${pane(0)}.querySelectorAll('button')].some((b) => b.textContent.includes('맨 아래로'))`), "옮긴 뒤에는 읽는 중");

  // 응답 중에 둘을 대기시키고, ↑로 마지막 것을 꺼냈다가 다시 넣는다.
  await say(page, 0, "[[stream]] 첫째");
  await type(page, "대기 하나");
  await type(page, "대기 둘");
  await page.waitFor(`${queued} === '대기 하나,대기 둘'`, "대기 2개");
  await press(page, "ArrowUp", 38);
  await page.waitFor(`${composer(0)}.value === '대기 둘' && ${queued} === '대기 하나'`, "↑로 꺼냄");
  await page.enter();
  await page.waitFor(`${queued} === '대기 하나,대기 둘'`, "다시 대기열 끝");

  await page.click(`${pane(0)}.querySelectorAll('.queue li [aria-label="바로 보내기"]')[1]`, "바로 보내기");
  await page.waitFor(`${sentTexts}.slice(-2).join() === '대기 둘,대기 하나' && ${idle(0)} && !${queued}`, "고른 것이 먼저, 나머지가 뒤이어 나감", 2500);
  expect(true, "바로 보내기: 응답을 멈추고 고른 메시지부터 보냄");

  // Esc 두 번. / 메뉴를 닫는 Esc는 세지 않는다.
  await say(page, 0, "[[stream]] 둘째");
  await page.type("/");
  await esc(page);
  await esc(page);
  await sleep(200);
  expect(await page.eval<boolean>(streaming), "메뉴를 닫은 Esc와 다음 Esc 한 번으로는 멈추지 않음");
  expect(await page.eval<boolean>(`${pane(0)}.textContent.includes('Esc를 한 번 더 누르면 중단')`), "첫 Esc에 안내");
  await esc(page);
  await page.waitFor(`!${streaming}`, "두 번째 Esc에 중단", 1500);
  expect(true, "Esc 두 번으로 중단");
  await press(page, "Backspace", 8);

  // 권한·질문 카드가 떠 있을 때 멈추면 카드를 걷고 대기 메시지가 나간다.
  await say(page, 0, "[[ask]] 물어봐");
  await type(page, "카드 뒤에");
  await page.waitFor(`${list}.querySelectorAll('[data-request]').length === 2`, "권한 카드와 질문 카드");
  await page.click(composer(0), "입력창");
  await esc(page);
  await esc(page);
  await page.waitFor(`${sentTexts}.at(-1) === '카드 뒤에' && !${list}.querySelector('[data-request]') && ${idle(0)}`, "카드를 걷고 대기 메시지 전송", 4000);
  expect(true, "멈추면 카드를 걷고 대기 메시지가 나감");
  const shot = (await page.send("Page.captureScreenshot", {})) as { data: string };
  if (process.env.GAON_UI_SHOT) await Bun.write(process.env.GAON_UI_SHOT, Buffer.from(shot.data, "base64"));
}
