// 작업 보드의 칸반: 할 일 적기·순서 바꾸기·끌어서 시작, 도는 목표를 끌어 중단, 못 놓는 열의 이유. 가짜 모델만 쓴다.
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const column = (id: string) => `document.querySelector('.board-columns [data-column="${id}"]')`;
const card = (id: string) => `document.querySelector('[data-card="${id}"]')`;
const todoCard = (text: string) => `[...${column("todo")}.querySelectorAll('[data-card]')].find((c) => c.querySelector('b').textContent === '${text}')`;
const todos = `[...${column("todo")}.querySelectorAll('[data-card] b')].map((b) => b.textContent).join()`;
const button = (root: string, label: string) => `[...document.querySelectorAll('${root} button')].find((b) => b.textContent.trim() === '${label}')`;

/** 실제 끌기 이벤트를 차례로 보낸다. 놓기 전의 안내 글을 돌려준다. */
const drag = (from: string, to: string, drop = true) => `(async () => {
  const data = new DataTransfer();
  const source = ${from};
  const target = ${to};
  const fire = async (el, type) => { el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data })); await new Promise((r) => setTimeout(r, 60)); };
  await fire(source, 'dragstart');
  await fire(target, 'dragover');
  const hint = document.querySelector('.board-hint')?.textContent ?? '';
  if (${drop}) await fire(target, 'drop');
  await fire(source, 'dragend');
  return hint;
})()`;

export async function kanbanCheck(run: Run): Promise<void> {
  const page = await openApp(run, { serverEnv: { GAON_SMOKE_BOARD: "1" } });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.click(button("aside.side", "작업 보드"), "작업 보드 열기");
  await page.waitFor(card("waiting"), "카드");

  const input = `${column("todo")}.querySelector('textarea')`;
  for (const text of ["첫째 일", "둘째 일"]) {
    await page.click(input, "할 일 입력");
    await page.type(text);
    await page.enter();
    await page.waitFor(todoCard(text), `${text} 추가`);
  }
  expect((await page.eval<string>(todos)) === "첫째 일,둘째 일", "적은 순서로 보임");
  await page.eval(drag(todoCard("둘째 일"), todoCard("첫째 일")));
  await page.waitFor(`${todos} === '둘째 일,첫째 일'`, "끌어서 순서 바꾸기");
  expect(true, "할 일은 끌어서 순서를 바꿈");

  const blocked = await page.eval<string>(drag(card("waiting"), column("running"), false));
  expect(blocked === "질문에 답해야 넘어갑니다", "못 놓는 열은 이유를 보임");

  await page.eval(drag(card("running"), column("done")));
  await page.waitFor(`document.querySelector('[role="dialog"]')?.textContent.includes('중단할까요')`, "중단 확인");
  await page.click(button('[role="dialog"]', "중단"), "중단");
  await page.waitFor(`${column("done")}.querySelector('[data-card="running"]')`, "중단한 카드는 끝 열");
  expect(true, "진행 중 카드를 끝에 놓으면 확인한 뒤 중단");

  await page.eval(drag(todoCard("둘째 일"), column("running")));
  await page.waitFor(`document.querySelector('[role="dialog"] .goal-start textarea')?.value === '둘째 일'`, "시작 확인창", 10_000);
  await page.click(button('[role="dialog"]', "시작"), "시작");
  await page.waitFor(`${todos} === '첫째 일' && [...document.querySelectorAll('.board-columns [data-card] b')].some((b) => b.textContent === '둘째 일' && !b.closest('[data-column="todo"]'))`, "할 일이 목표가 됨", 20_000);
  expect(true, "할 일을 진행 중에 놓으면 설정을 확인하고 시작");
}
