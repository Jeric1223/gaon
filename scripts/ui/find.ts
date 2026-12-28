// 대화에서 찾기(⌘F)와 닫은 채팅 다시 열기(⇧⌘T). 제품과 같은 빌드에서 키를 눌러 확인한다.
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect, idle, pane, say } from "./common";

const META = 4;
const SHIFT = 8;
async function press(page: Page, key: string, code: string, keyCode: number, modifiers = 0): Promise<void> {
  for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: keyCode, modifiers });
}
const find = (page: Page) => press(page, "f", "KeyF", 70, META);

const list = `${pane(0)}.querySelector('.messages')`;
const box = `document.querySelector('.chat-find input')`;
const count = `document.querySelector('.chat-find-count')?.textContent`;
/** 지금 강조한 곳의 글과, 대화 상자 안에 보이는지. */
const current = `(() => {
  const r = [...(CSS.highlights.get('chat-find-current') ?? [])][0];
  if (!r) return null;
  const at = r.getBoundingClientRect(), view = ${list}.getBoundingClientRect();
  return { text: r.toString(), seen: at.height > 0 && at.top >= view.top - 1 && at.bottom <= view.bottom + 1 };
})()`;
type Current = { text: string; seen: boolean } | null;

async function retype(page: Page, text: string): Promise<void> {
  await page.eval(`${box}.select()`);
  await page.type(text);
}

export async function findCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, "[[tool]] 도구를 써 줘");
  await page.waitFor(idle(0), "도구 답");
  await say(page, 0, "[[long]] 긴 답");
  await page.waitFor(`${idle(0)} && ${list}.scrollHeight > ${list}.clientHeight * 2`, "긴 답");

  await page.click(composer(0), "입력창");
  await find(page);
  await page.waitFor(`document.activeElement === ${box}`, "찾기 칸에 초점");
  expect(true, "⌘F로 찾기 칸이 열림");

  expect(await page.eval<boolean>(`!${list}.querySelector('details.tool').open`), "도구 줄은 접혀 있음");
  await page.type("숨은낱말");
  await page.waitFor(`${count} === '1/1'`, "접힌 입력의 결과");
  await page.waitFor(`${list}.querySelector('details.tool').open`, "도구 줄이 펼쳐짐");
  const hidden = await page.eval<Current>(current);
  expect(hidden?.text === "숨은낱말" && hidden.seen, "접힌 도구 줄을 펼쳐 찾은 곳으로 이동");

  await retype(page, "긴 답 1번째");
  await page.waitFor(`${count} === '1/1'`, "맨 위 글의 결과");
  const top = await page.eval<Current>(current);
  expect(top?.text === "긴 답 1번째" && top.seen, "화면 밖의 글로 스크롤");

  await retype(page, "번째 문단");
  await page.waitFor(`${count} === '80/80'`, "가장 최근 것부터");
  await page.enter();
  await page.waitFor(`${count} === '79/80'`, "Enter는 위로");
  await press(page, "Enter", "Enter", 13, SHIFT);
  await page.waitFor(`${count} === '80/80'`, "⇧Enter는 아래로");
  expect(true, "Enter·⇧Enter로 결과를 오감");

  await retype(page, "어디에도 없는 글");
  await page.waitFor(`${count} === '없음'`, "없는 글");
  await press(page, "Escape", "Escape", 27);
  await page.waitFor(`!${box} && document.activeElement === ${composer(0)}`, "Esc로 닫고 입력창으로");
  expect(await page.eval<number>(`CSS.highlights.get('chat-find').size + CSS.highlights.get('chat-find-current').size`) === 0, "닫으면 강조가 사라짐");

  await press(page, "`", "Backquote", 192, 2);
  await page.waitFor(`document.querySelector('.term-panel .xterm-helper-textarea')`, "하단 터미널", 15_000);
  await page.eval(`document.querySelector('.term-panel .xterm-helper-textarea').focus()`);
  await find(page);
  await page.waitFor(`document.querySelector('.term-search')`, "터미널 찾기 칸");
  expect(await page.eval<boolean>(`!${box}`), "터미널의 ⌘F는 터미널 찾기 그대로");
}

export async function reopenCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, "첫째 채팅의 글");
  await page.waitFor(idle(0), "첫째 답");
  const tabs = `document.querySelectorAll('[role="tab"]').length`;
  const texts = `[...document.querySelectorAll('.pane-body .msg.user')].map((m) => m.firstChild.textContent)`;
  await press(page, "t", "KeyT", 84, META);
  await page.waitFor(`${tabs} === 2 && ${composer(0)}`, "새 채팅");
  await say(page, 0, "둘째 채팅의 글");
  await page.waitFor(idle(0), "둘째 답");

  await press(page, "w", "KeyW", 87, META);
  await page.waitFor(`${tabs} === 1`, "둘째 탭 닫기");
  await press(page, "T", "KeyT", 84, META | SHIFT);
  await page.waitFor(`${tabs} === 2 && ${texts}.includes('둘째 채팅의 글')`, "닫은 채팅이 대화와 함께 돌아옴");
  expect(true, "⇧⌘T로 닫은 채팅을 대화와 함께 다시 열기");
  await page.waitFor(composer(0), "되살린 채팅의 입력창");
  await say(page, 0, "이어서 보낸 글");
  await page.waitFor(idle(0), "이어진 답");
  expect(true, "되살린 채팅에 이어서 보내기");
  await press(page, "T", "KeyT", 84, META | SHIFT);
  await new Promise((r) => setTimeout(r, 300));
  expect(await page.eval<number>(tabs) === 2, "닫은 것이 더 없으면 그대로");
}
