// 긴 채팅의 성능을 시간 대신 "다시 그린 횟수"로 지킨다(시간은 `bun run perf`). 횟수는 점검용 빌드에서만 센다.
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect, idle, say } from "./common";

const renders = "(globalThis.__gaonRenders ?? 0)";
const reset = "void (globalThis.__gaonRenders = 0)";

export async function renderCheck(run: Run): Promise<void> {
  const page = await openApp(run, { viteConfig: path.join(import.meta.dirname, "vite.crash.ts") });
  await page.waitFor(composer(0), "입력창", 20_000);
  for (const n of [1, 2, 3]) {
    await say(page, 0, `${n}번째 글`);
    await page.waitFor(`${idle(0)} && document.querySelectorAll('.md-table').length === ${n}`, `${n}번째 답`);
  }
  await page.eval(reset);
  await page.click(composer(0), "입력창");
  for (const ch of "다시 그리기") await page.type(ch);
  await page.waitFor(`${composer(0)}.value === '다시 그리기'`, "입력");
  const typed = await page.eval<number>(renders);
  expect(typed === 0, `글을 치는 동안 지난 답을 다시 그리지 않음 (${typed}번)`);

  // 입력창을 비우려고 친 글을 보낸다.
  await page.enter();
  await page.waitFor(`${idle(0)} && document.querySelectorAll('.md-table').length === 4`, "네 번째 답");
  await page.eval(reset);
  await say(page, 0, "[[stream]] 조각");
  await page.waitFor(`${idle(0)} && document.body.textContent.includes('조각 40 2번째')`, "스트리밍 끝", 20_000);
  const streamed = await page.eval<number>(renders);
  expect(streamed > 0 && streamed <= 40, `스트리밍 조각 40개 동안 자라는 답만 다시 그림 (${streamed}번)`);
}
