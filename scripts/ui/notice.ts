// 알림을 누르면 설정 화면이 열려 있어도 그 채팅이 보인다. OS 알림과 Electron 다리는 가짜를 끼운다(창 띄우기는 desktop/window.test.ts).
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect, say } from "./common";

export async function noticeCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.eval(`void (window.__notes = [], window.__shown = 0,
    window.Notification = class { static permission = "granted"; constructor(title) { this.title = title; window.__notes.push(this); } close() {} },
    document.hasFocus = () => false,
    window.gaon = { setStatus() {}, pickFolder: async () => null, showWindow() { window.__shown++; } })`);
  await say(page, 0, "[[stream]] 조각");
  await page.click(`document.querySelector('.settings-link')`, "설정 버튼");
  await page.waitFor(`document.querySelector('[data-slot="settings-nav-item"]')`, "설정 화면");
  await page.waitFor(`window.__notes.length === 1`, "응답 완료 알림", 20_000);
  expect(await page.eval<boolean>(`!document.querySelector('.msg.user')`), "알림이 왔을 때는 설정 화면이 채팅을 가림");
  await page.eval(`void window.__notes[0].onclick()`);
  await page.waitFor(`!document.querySelector('[data-slot="settings-nav-item"]') && document.querySelector('.msg.user')`, "채팅 화면");
  expect(await page.eval<boolean>(`window.__shown === 1`), "알림을 누르면 창을 띄우고 설정을 닫아 채팅을 보여 줌");
}
