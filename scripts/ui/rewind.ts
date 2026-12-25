// 되돌리기 버튼·확인 창. 세션은 가짜라 파일은 바뀌지 않는다(실제 되돌리기는 server/harness/rewind.test.ts).
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect, idle, say } from "./common";

const BUTTON = `document.querySelectorAll('.msg.user .msg-rewind')`;
const dialog = `document.querySelector('[role="dialog"]')`;
const dialogText = `(${dialog}?.textContent ?? "")`;
const dialogButton = (label: string) => `[...(${dialog}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === ${JSON.stringify(label)})`;

export async function rewindCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, "기준 없는 글");
  await page.waitFor(idle(0), "답");
  await say(page, 0, "[[rewind]] 파일 고쳐 줘");
  await page.waitFor(idle(0), "답");
  await page.waitFor(`${BUTTON}.length === 2 && ${BUTTON}[1].getAttribute('aria-disabled') === 'false'`, "버튼");
  expect((await page.eval<number>(`${BUTTON}.length`)) === 2, "내 메시지마다 버튼이 있음");

  expect(await page.eval<boolean>(`${BUTTON}[0].getAttribute('aria-disabled') === 'true' && ${BUTTON}[0].title.includes('되돌릴 기준이 없습니다')`), "기준 없는 글의 버튼은 꺼져 있고 이유가 있음");
  await page.click(`${BUTTON}[0]`, "꺼진 버튼");
  await page.waitFor(`${dialogText}.includes('되돌릴 기준이 없습니다')`, "꺼진 이유");
  expect(!(await page.eval<boolean>(`!!${dialogButton("되돌리기")}`)), "꺼진 버튼의 창에는 실행 버튼이 없음");
  await page.click(dialogButton("닫기"), "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");

  await page.click(`${BUTTON}[1]`, "되돌리기 버튼");
  await page.waitFor(`${dialogText}.includes('파일 2개가 바뀝니다 · +3줄 −1줄')`, "미리보기");
  expect(await page.eval<boolean>(`${dialogText}.includes('src/app.ts') && ${dialogText}.includes('notes.md') && !${dialogText}.includes('파일을 되돌렸습니다')`), "확인 전: 파일 목록과 줄 수를 보여 주고 실행하지 않음");
  await page.click(dialogButton("취소"), "취소");
  await page.waitFor(`!${dialog}`, "창 닫힘");
  await page.click(`${BUTTON}[1]`, "되돌리기 버튼");
  await page.waitFor(dialogButton("되돌리기"), "실행 버튼");
  await page.click(dialogButton("되돌리기"), "되돌리기");
  await page.waitFor(`${dialogText}.includes('파일을 되돌렸습니다')`, "완료");
  expect(true, "확인하면 실행하고 결과를 알림");
  await page.click(dialogButton("닫기"), "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");

  await say(page, 0, "[[stream]] 조각");
  await page.waitFor(`${BUTTON}[1]?.title.includes('응답이 끝난 뒤')`, "응답 중 이유");
  expect(await page.eval<boolean>(`[...${BUTTON}].every((b) => b.getAttribute('aria-disabled') === 'true')`), "응답 중에는 모든 버튼이 꺼지고 이유가 있음");
  await page.waitFor(`${idle(0)} && ${BUTTON}[1].getAttribute('aria-disabled') === 'false'`, "끝나면 다시 켜짐", 20_000);

  await page.reload();
  await page.waitFor(`${composer(0)} && ${BUTTON}[1]?.getAttribute('aria-disabled') === 'false'`, "새로고침 뒤", 20_000);
  expect(true, "새로고침 뒤 지난 글의 버튼도 켜짐");
}
