// 답할 것 모아 보기: 여러 채팅·목표의 요청을 ⇧⌘J 패널에서 채팅을 옮기지 않고 답한다. 모델은 부르지 않는다.
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect, idle, say } from "./common";

const panel = `document.querySelector('.inbox-panel')`;
const items = `[...document.querySelectorAll('.inbox-item')]`;
const status = `document.querySelector('[data-slot="status-inbox"]')`;
const chatText = `document.querySelector('.messages')?.textContent`;
const button = (root: string, text: string) => `[...(${root}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === '${text}' && !b.disabled)`;

async function chord(page: Page, key: string, code: string, vk: number, modifiers: number): Promise<void> {
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, modifiers });
}
const META = 4;
const SHIFT = 8;

export async function inboxCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, "[[ask]] 첫째 채팅");
  await page.waitFor(`${status}?.textContent === '답할 것 2'`, "상태 표시줄의 수", 20_000);
  await chord(page, "t", "KeyT", 84, META);
  await page.waitFor(`${composer(0)} && !${chatText}.includes('첫째 채팅')`, "새 채팅");

  await chord(page, "J", "KeyJ", 74, META | SHIFT);
  await page.waitFor(`${items}.length === 2`, "패널의 카드");
  expect(await page.eval<boolean>(`document.activeElement === ${panel}.querySelector('h2')`), "⇧⌘J로 열고, 초점은 허용 단추가 아니라 제목에 둠");
  expect(await page.eval<boolean>(`${items}.every((i) => i.querySelector('.inbox-where').textContent.includes('첫째 채팅')) && ${panel}.textContent.includes('rm -rf build') && !${panel}.textContent.includes('모두 허용') && !${chatText}.includes('첫째 채팅')`), "프로젝트·채팅 이름과 실제 명령을 보이고, 채팅을 옮기지 않음");

  // 새 카드가 와도 쓰던 답과 초점이 남는다.
  await say(page, 0, "[[ask]] 둘째 채팅");
  const typed = `${items}[1].querySelector('.q-typed') ?? ${items}[0].querySelector('.q-typed')`;
  await page.click(typed, "직접 입력");
  await page.type("쓰던 답");
  await page.waitFor(`${items}.length === 4`, "새 카드", 20_000);
  expect(await page.eval<boolean>(`document.activeElement.value === '쓰던 답' && ${items}.slice(2).every((i) => i.querySelector('.inbox-where').textContent.includes('둘째 채팅'))`), "새 카드는 끝에 붙고 쓰던 답과 초점을 건드리지 않음");

  const first = `${items}.filter((i) => i.querySelector('.inbox-where').textContent.includes('첫째 채팅'))`;
  await page.click(button(`${first}[0]`, "거부") + ` ?? ${button(`${first}[1]`, "거부")}`, "거부");
  await page.waitFor(`${items}.length === 3`, "답한 카드가 사라짐");
  await page.click(button(`${first}[0]`, "건너뛰기"), "건너뛰기");
  await page.waitFor(`${items}.length === 2 && ${status}.textContent === '답할 것 2' && ${chatText}.includes('둘째 채팅')`, "남은 카드");
  expect(true, "채팅을 옮기지 않고 답하면 카드와 수가 줄어듦");

  await page.click(`${items}[0].querySelector('.inbox-where')`, "채팅 이름");
  await page.waitFor(`${chatText}.includes('둘째 채팅')`, "그 채팅");
  await page.click(`${items}[0].querySelector('.inbox-where')`, "채팅 이름");
  await page.click(button(`${items}.find((i) => i.querySelector('.q-typed'))`, "건너뛰기"), "건너뛰기");
  await page.click(button(`${items}[0]`, "거부"), "거부");
  await page.waitFor(`${items}.length === 0 && !${status} && ${panel}.textContent.includes('답할 것이 없습니다')`, "빈 패널");

  // 목표의 질문. 앞 응답이 끝나야 목표를 시작할 수 있다.
  await page.waitFor(idle(0), "응답 끝");
  await page.click(composer(0), "입력창");
  await page.type("/goal [[ask]] 결제 수단 고르기");
  await page.enter();
  await page.waitFor(`document.querySelector('.goal-start')`, "설정 상자");
  await page.click(`[...document.querySelectorAll('.goal-start button')].find((b) => b.textContent.trim().startsWith('시작'))`, "시작");
  await page.waitFor(`${items}.length === 1 && ${items}[0].textContent.includes('카드 결제도 넣을까요?')`, "목표의 질문", 20_000);
  await page.click(`${items}[0].querySelector('[aria-label="비서 질문에 답하기"]')`, "답 칸");
  await page.type("네");
  await page.enter();
  await page.waitFor(`${items}.length === 0`, "답한 질문");
  expect(true, "목표의 질문도 패널에서 답함");

  await chord(page, "J", "KeyJ", 74, META | SHIFT);
  await page.waitFor(`!${panel}`, "닫힘");
  expect(page.errors.length === 0, "⇧⌘J로 닫고, 페이지 예외가 없음");
}
