// 칸을 나누고 닫고 끌어도 남은 칸은 다시 마운트되지 않는다(브라우저 칸의 webview가 다시 읽히지 않는 근거). 경계선 끌기도 본다.
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const boxes = `[...document.querySelectorAll('.pane-leaf')].map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })`;
const key = (k: string, shift = false) => `void window.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', code: 'Key${k.toUpperCase()}', metaKey: true, shiftKey: ${shift}, bubbles: true }))`;

export async function splitCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.eval(`void (window.__first = document.querySelector('.pane-leaf'))`);
  const same = () => page.eval<boolean>(`window.__first === document.querySelector('.pane-leaf') && window.__first.isConnected`);
  const [whole] = await page.eval<number[][]>(boxes);
  await page.eval(key("d"));
  await page.waitFor(`document.querySelectorAll('.pane-leaf').length === 2`, "오른쪽으로 나눔");
  const [a, b] = await page.eval<number[][]>(boxes);
  expect(await same(), "나눠도 있던 칸은 그대로다");
  expect(Math.abs(a![2]! - whole![2]! / 2) <= 2 && b![0]! >= a![0]! + a![2]! - 1 && a![3] === whole![3], "좌우 반씩 놓임");

  const drag = async (selector: string, dx: number, dy: number) => {
    const at = await page.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const mouse = (type: string, x: number, y: number) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: 1, clickCount: 1 });
    await mouse("mousePressed", at.x, at.y);
    await mouse("mouseMoved", at.x + dx, at.y + dy);
    await mouse("mouseReleased", at.x + dx, at.y + dy);
  };
  await drag(".pane-divider-col", 100, 0);
  await page.waitFor(`Math.abs(document.querySelector('.pane-leaf').getBoundingClientRect().width - ${a![2]! + 100}) <= 3`, "경계선 끌기(좌우)");
  expect(true, "세로 경계선을 끌면 너비가 따라감");

  await page.eval(key("d", true));
  await page.waitFor(`document.querySelectorAll('.pane-leaf').length === 3`, "아래로 나눔");
  const three = await page.eval<number[][]>(boxes);
  await drag(".pane-divider-row", 0, 60);
  await page.waitFor(`Math.abs(document.querySelectorAll('.pane-leaf')[1].getBoundingClientRect().height - ${three[1]![3]! + 60}) <= 3`, "경계선 끌기(위아래)");
  expect(await same(), "아래로 나누고 끌어도 있던 칸은 그대로다");

  // 새 채팅을 열면 남은 빈 칸은 접히고, 그 채팅 탭을 닫으면 그 칸도 닫힌다(빈 칸은 ⌘W 대상이 아니다).
  await page.eval(key("t"));
  await page.waitFor(`document.querySelectorAll('.pane-leaf').length === 2 && document.querySelectorAll('.pane-leaf')[1].querySelector('textarea:not([disabled])')`, "빈 칸이 접히고 새 채팅", 20_000);
  expect(await same(), "빈 칸이 접혀도 있던 칸은 그대로다");
  await page.eval(key("w"));
  await page.waitFor(`document.querySelectorAll('.pane-leaf').length === 1`, "칸 닫기");
  expect(await same(), "다른 칸을 닫아도 있던 칸은 그대로다");
}
