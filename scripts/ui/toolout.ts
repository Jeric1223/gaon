// 도구 줄을 펼치면 결과가 보인다: 펼칠 때만 받고, 실패는 오류 색, 팩 결과는 숨김.
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect, idle, pane, say } from "./common";

const chip = (n: number) => `${pane(0)}.querySelectorAll('details.msg.tool')[${n}]`;
const seen = (word: string) => `document.body.textContent.includes(${JSON.stringify(word)})`;

export async function tooloutCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, "[[toolout]] 해 줘");
  await page.waitFor(`${idle(0)} && ${chip(3)}`, "도구 줄 4개");
  expect(!(await page.eval<boolean>(seen("성공결과낱말"))), "펼치기 전에는 결과를 받지 않음");
  const show = async (n: number, what: string, cond: string) => {
    await page.click(`${chip(n)}.querySelector('summary')`, what);
    await page.waitFor(`${chip(n)}.open && (${cond})`, what);
    expect(true, what);
  };
  const out = (n: number) => `${chip(n)}.querySelector('.tool-output')`;
  await show(0, "입력 아래에 결과", `${out(0)}?.textContent === '성공결과낱말' && !!${chip(0)}.querySelector('.tool-input:not(.tool-output)')`);
  await show(1, "실패한 결과는 따로 표시", `${out(1)}?.textContent === '실패결과낱말' && ${out(1)}.classList.contains('failed')`);
  expect(await page.eval<boolean>(`getComputedStyle(${out(1)}).color !== getComputedStyle(${out(0)}).color`), "실패 결과는 다른 색");
  await show(2, "입력 없는 도구의 빈 결과", `${chip(2)}.querySelector('.tool-note')?.textContent === '결과 없음'`);
  await show(3, "팩 결과는 숨겼다고 적음", `${chip(3)}.querySelector('.tool-note')?.textContent === '팩·DB 도구의 결과는 숨깁니다'`);
  expect(!(await page.eval<boolean>(seen("잔고비밀낱말"))), "팩 결과가 화면에 없음");
  const shot = (await page.send("Page.captureScreenshot", {})) as { data: string };
  if (process.env.GAON_UI_SHOT) await Bun.write(process.env.GAON_UI_SHOT, Buffer.from(shot.data, "base64"));
}
