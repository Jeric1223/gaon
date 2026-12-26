// 알림이나 메뉴 막대에서 채팅을 고르면 설정 화면이 열려 있어도 그 채팅이 보인다. OS 알림과 Electron 다리는 가짜를 끼운다(창 띄우기는 desktop/window.test.ts, 메뉴 막대는 scripts/tray-check.ts).
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect, say } from "./common";

export async function noticeCheck(run: Run): Promise<void> {
  const page = await openApp(run, { initScript: `window.__tray = []; window.gaon = { setStatus() {}, pickFolder: async () => null, showWindow() { window.__shown++; }, setTray(x) { window.__tray.push(x); }, onReveal(f) { window.__reveal = f; return () => {}; } }` });
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.eval(`void (window.__notes = [], window.__shown = 0,
    window.Notification = class { static permission = "granted"; constructor(title) { this.title = title; window.__notes.push(this); } close() {} },
    document.hasFocus = () => false)`);
  await say(page, 0, "[[stream]] 조각");
  await page.click(`document.querySelector('.settings-link')`, "설정 버튼");
  await page.waitFor(`document.querySelector('[data-slot="settings-nav-item"]')`, "설정 화면");
  await page.waitFor(`window.__notes.length === 1`, "응답 완료 알림", 20_000);
  expect(await page.eval<boolean>(`!document.querySelector('.msg.user')`), "알림이 왔을 때는 설정 화면이 채팅을 가림");
  await page.eval(`void window.__notes[0].onclick()`);
  await page.waitFor(`!document.querySelector('[data-slot="settings-nav-item"]') && document.querySelector('.msg.user')`, "채팅 화면");
  expect(await page.eval<boolean>(`window.__shown === 1`), "알림을 누르면 창을 띄우고 설정을 닫아 채팅을 보여 줌");

  const item = `window.__tray.flat().find((i) => i.kind === 'working' && i.title.endsWith('[[stream]] 조각'))`;
  expect(await page.eval<boolean>(`!!${item} && window.__tray.at(-1).length === 0`), "응답 중에는 메뉴 막대에 진행 중으로 보내고, 끝나서 읽으면 비움");
  await page.click(`document.querySelector('[aria-label="탭 추가"]')`, "탭 추가 버튼");
  await page.click(`[...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent === '새 채팅')`, "새 채팅 메뉴");
  await page.waitFor(`document.querySelectorAll('[role="tab"]').length === 2 && ${composer(0)} && !document.querySelector('.msg')`, "빈 새 탭");
  await page.click(`document.querySelector('.settings-link')`, "설정 버튼");
  await page.waitFor(`document.querySelector('[data-slot="settings-nav-item"]')`, "설정 화면");
  await page.eval(`void window.__reveal({ workspaceId: ${item}.workspaceId, chatId: ${item}.chatId })`);
  await page.waitFor(`document.querySelectorAll('[role="tab"]')[0]?.getAttribute('aria-selected') === 'true' && document.querySelector('.msg.user')`, "고른 채팅");
  expect(true, "메뉴 막대에서 고르면 설정을 닫고 다른 탭에 있던 그 채팅으로 감");

  await page.click(`document.querySelector('.chief-link')`, "비서");
  await page.waitFor(`document.querySelector('section.chief')`, "비서 화면");
  await page.eval(`void window.__reveal({ workspaceId: ${item}.workspaceId, chatId: ${item}.chatId })`);
  await page.waitFor(`!document.querySelector('section.chief') && document.querySelector('.msg.user')`, "비서 화면을 닫은 채팅");
  expect(true, "비서 화면이 열려 있어도 고른 채팅을 보여 줌");
}
