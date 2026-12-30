// 채팅 대화에서 끌어서 선택해도 바로 복사된다(터미널과 같다). 입력창의 선택은 건드리지 않는다.
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect, say } from "./common";

const FAKE_CLIPBOARD = `Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => void (window.__copied = t) } });`;
const SAID = "드래그해서 복사할 문장";

export async function chatcopyCheck(run: Run): Promise<void> {
  const page = await openApp(run, { initScript: FAKE_CLIPBOARD });
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, SAID);

  // 보낸 글자가 그려진 자리.
  const box = await page.eval<{ l: number; r: number; y: number }>(`(() => { const m = document.querySelector('.messages .msg.user'); const range = document.createRange(); range.selectNodeContents(m.firstChild); const r = range.getBoundingClientRect(); return { l: r.left, r: r.right, y: r.top + r.height / 2 }; })()`);
  const mouse = (type: string, x: number, y: number) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await mouse("mousePressed", from.x, from.y);
    await mouse("mouseMoved", to.x, to.y);
    await mouse("mouseReleased", to.x, to.y);
  };
  const copied = () => page.eval<string>(`window.__copied ?? ''`);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const start = { x: box.l + 1, y: box.y };

  await drag(start, { x: box.r - 1, y: box.y });
  await page.waitFor(`window.__copied === ${JSON.stringify(SAID)}`, "끌어서 선택하면 복사됨");
  expect(true, "끌어서 선택하면 복사됨");
  await page.waitFor(`document.querySelector('.term-toast')`, "복사됨 표시");

  const ask = `[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('이 부분 묻기'))`;
  await page.waitFor(ask, "이 부분 묻기");
  await page.click(ask, "이 부분 묻기");
  await page.waitFor(`${composer(0)}.value === ${JSON.stringify(`> ${SAID}\n`)} && document.activeElement === ${composer(0)} && !${ask}`, "인용으로 넣기");
  expect(true, "이 부분 묻기가 고른 글을 인용으로 입력창에 넣고 초점을 옮김");
  await drag(start, { x: box.r - 1, y: box.y });
  await page.waitFor(ask, "다시 선택");
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "l", code: "KeyL", windowsVirtualKeyCode: 76, modifiers: 4 });
  await page.waitFor(`${composer(0)}.value.split(${JSON.stringify(`> ${SAID}`)}).length === 3 && !${ask}`, "⌘L로 인용");
  expect(true, "⌘L로도 쓰던 글 뒤에 인용을 넣음");
  await drag(start, { x: box.r - 1, y: box.y });
  await page.waitFor(ask, "선택");
  await page.eval(`window.getSelection().removeAllRanges()`);
  await page.waitFor(`!${ask}`, "선택이 풀림");
  expect(true, "선택이 풀리면 단추도 사라짐");
  await page.eval(`${composer(0)}.select()`);
  await page.type(" ");
  await drag(start, { x: box.r - 1, y: box.y });
  // 복사는 손을 뗀 다음 박자에 한다. 끝난 뒤에 'keep'을 넣어야 덮이지 않는다.
  await page.waitFor(ask, "누르기 전의 선택");

  await page.eval(`void (window.__copied = 'keep')`);
  const middle = { x: (box.l + box.r) / 2, y: box.y };
  await drag(middle, middle);
  await sleep(200);
  expect((await copied()) === "keep", "선택한 곳을 누르기만 하면 클립보드를 덮지 않음");

  await page.click(composer(0), "입력창");
  await page.type("입력 중인 글");
  await page.eval(`document.querySelector('.pane-body textarea').select()`);
  const input = await page.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('.pane-body textarea').getBoundingClientRect(); return { x: r.left + 12, y: r.top + r.height / 2 }; })()`);
  await drag(input, { x: input.x + 60, y: input.y });
  await sleep(200);
  expect((await copied()) === "keep", "입력창에서 끌어 고치는 것은 복사하지 않음");
}
