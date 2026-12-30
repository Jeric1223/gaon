// 터미널에서 끌어서 선택하면 바로 복사된다(Orca와 같다). 클립보드는 가짜로 바꿔 무엇을 썼는지 본다.
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const FAKE_CLIPBOARD = `Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => void (window.__copied = t) } });`;
/** 가짜 터미널이 첫 줄에 찍는 글(scripts/smoke/server.ts). */
const MARK = "가짜 터미널";
const ALT = 1;

export async function termcopyCheck(run: Run): Promise<void> {
  const page = await openApp(run, { initScript: FAKE_CLIPBOARD });
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.eval(`void window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backquote', key: '\`', ctrlKey: true, bubbles: true }))`);
  await page.waitFor(`document.querySelector('.term-view .xterm-screen')`, "터미널", 20_000);
  const box = await page.eval<{ l: number; t: number; r: number; b: number }>(`(() => { const r = document.querySelector('.term-view .xterm-screen').getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; })()`);

  const mouse = (type: string, x: number, y: number, modifiers = 0) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, modifiers });
  const drag = async (to = { x: box.r - 2, y: box.b - 2 }, modifiers = 0) => {
    await page.eval(`void (window.__copied = undefined)`);
    await mouse("mousePressed", box.l + 1, box.t + 1, modifiers);
    await mouse("mouseMoved", to.x, to.y, modifiers);
    await mouse("mouseReleased", to.x, to.y, modifiers);
  };
  const click = async () => {
    await mouse("mousePressed", box.l + 30, box.t + 30);
    await mouse("mouseReleased", box.l + 30, box.t + 30);
  };
  const copied = () => page.eval<string>(`window.__copied ?? ''`);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // 첫 줄이 그려질 때까지 다시 끌어 본다.
  for (let i = 0; i < 50 && !(await copied()).includes(MARK); i++) {
    await sleep(100);
    await click();
    await drag();
  }
  expect((await copied()).includes(MARK), "끌어서 선택하면 복사됨");
  await page.waitFor(`document.querySelector('.term-toast')`, "복사됨 표시");

  await page.eval(`void (window.__copied = 'keep')`);
  await click();
  expect((await copied()) === "keep", "끌지 않고 누르기만 하면 클립보드를 덮지 않음");

  await drag({ x: box.r - 2, y: box.b + 40 });
  expect((await copied()).includes(MARK), "터미널 밖에서 손을 떼도 복사됨");

  // 마우스를 직접 받는 프로그램(vim·tmux 등) 안에서는 ⌥를 누르고 끈다.
  await click();
  await page.type("mouse-on");
  await sleep(500);
  await drag();
  expect((await copied()) === "", "마우스를 받는 프로그램에서 그냥 끌면 프로그램에 전달됨");
  await drag(undefined, ALT);
  expect((await copied()).includes(MARK), "⌥를 누르고 끌면 선택해서 복사됨");

  // ⌘L: 선택(없으면 보이는 화면)을 입력창에. 쓰던 글은 남기고 보내지 않는다.
  await page.click(composer(0), "입력창");
  await page.type("쓰던 글");
  await click();
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "l", code: "KeyL", windowsVirtualKeyCode: 76, modifiers: 4 });
  await page.waitFor(`${composer(0)}.value.startsWith('쓰던 글\\n\\n\`\`\`\\n') && ${composer(0)}.value.includes(${JSON.stringify(MARK)}) && ${composer(0)}.value.endsWith('\`\`\`') && document.activeElement === ${composer(0)}`, "⌘L로 입력창에 넣기");
  expect(await page.eval<boolean>(`!document.querySelector('.messages .msg.user')`), "⌘L은 보이는 화면을 코드 블록으로 쓰던 글 뒤에 넣고, 보내지 않음");
}
