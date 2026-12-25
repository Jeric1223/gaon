// 읽던 위치 유지와 "맨 아래로" 버튼. 제품과 같은 빌드에서 scrollTop을 잰다.
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect, idle, pane, say } from "./common";

const list = `${pane(0)}.querySelector('.messages')`;
const button = `[...${pane(0)}.querySelectorAll('button')].find((b) => b.textContent.includes('맨 아래로'))`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function measure(page: Page, label: string) {
  const m = await page.eval<{ top: number; height: number; below: number; button: boolean }>(
    `(() => { const el = ${list}; return { top: Math.round(el.scrollTop), height: el.scrollHeight, below: Math.round(el.scrollHeight - el.scrollTop - el.clientHeight), button: !!${button} }; })()`,
  );
  console.log(`  ${label}: scrollTop=${m.top} scrollHeight=${m.height} 아래 남은 px=${m.below} 버튼=${m.button ? "보임" : "없음"}`);
  return m;
}
const grown = (page: Page, from: number) => page.waitFor(`${list}.scrollHeight > ${from + 300}`, "답이 더 자람");
async function scrollUp(page: Page) {
  await page.wheel(list, -600);
  await sleep(200);
}

export async function scrollCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, "[[long]] 긴 답");
  await page.waitFor(`${idle(0)} && ${list}.scrollHeight > ${list}.clientHeight * 2`, "긴 답");
  const start = await measure(page, "긴 답 뒤");
  expect(start.below <= 40 && !start.button, "맨 아래에 있으면 따라가고 버튼이 없음");

  // 1) 스트리밍 중에 위로 올린다.
  await say(page, 0, "[[stream]] 첫째");
  await grown(page, start.height);
  const following = await measure(page, "스트리밍 중(맨 아래)");
  expect(following.below <= 40, "스트리밍 중 맨 아래를 따라감");
  await scrollUp(page);
  const reading = await measure(page, "위로 올린 직후");
  await grown(page, reading.height);
  const after = await measure(page, "조각이 더 온 뒤");
  expect(after.top === reading.top, `스트리밍 중 읽던 위치 유지 (${reading.top} → ${after.top})`);
  expect(after.button, "맨 아래로 버튼이 보임");

  await page.click(button, "맨 아래로");
  await sleep(100);
  const jumped = await measure(page, "버튼 누른 뒤");
  expect(jumped.below <= 40 && !jumped.button, "버튼을 누르면 맨 아래로 가고 버튼이 사라짐");
  await grown(page, jumped.height);
  const again = await measure(page, "이후 조각");
  expect(again.below <= 40 && !again.button, "이후 새 글을 다시 따라감");
  await page.waitFor(idle(0), "첫째 스트리밍 끝", 15_000);

  // 2) 새 답이 오기 전에 올려 둔다(새 메시지). 내가 보낸 직후에는 맨 아래로 간다.
  await scrollUp(page);
  await say(page, 0, "[[stream]] 둘째");
  await sleep(150);
  const sent = await measure(page, "올려 둔 채 보낸 직후");
  expect(sent.below <= 40, "내가 보내면 맨 아래로");
  await scrollUp(page);
  const waiting = await measure(page, "새 답이 오기 전 위로");
  await grown(page, waiting.height);
  const arrived = await measure(page, "새 메시지 도착 뒤");
  expect(arrived.top === waiting.top && arrived.button, `새 메시지가 와도 위치 유지 (${waiting.top} → ${arrived.top})`);
}
