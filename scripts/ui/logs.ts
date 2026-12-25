// 설정의 "로그 폴더 열기". 브라우저에는 Electron 다리가 없어 가짜를 끼운다(실제 메인 쪽은 desktop/logs.test.ts).
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const nav = `[...document.querySelectorAll('[data-slot="settings-nav-item"]')].find((b) => b.textContent === '문제 해결')`;
const button = `[...document.querySelectorAll('button')].find((b) => b.textContent === '로그 폴더 열기')`;

export async function logsCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.click(`document.querySelector('.settings-link')`, "설정 버튼");
  await page.waitFor(`document.querySelector('[data-slot="settings-nav-item"]')`, "설정 화면");
  expect(await page.eval<boolean>(`!(${nav})`), "브라우저에서는 문제 해결 항목이 없음");
  await page.click(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('앱으로 돌아가기'))`, "돌아가기");

  await page.eval(`void (window.__calls = [], window.__result = "", window.gaon = { setStatus() {}, pickFolder: async () => null, openLogs: async (...a) => (window.__calls.push(a), window.__result) })`);
  await page.click(`document.querySelector('.settings-link')`, "설정 버튼");
  await page.click(nav, "문제 해결");
  await page.click(button, "로그 폴더 열기");
  await page.waitFor("window.__calls.length === 1", "열기 요청");
  expect(await page.eval<boolean>(`window.__calls[0].length === 0 && !document.querySelector('[role="alert"]')`), "열기 요청을 인자 없이 보냄, 성공하면 경고 없음");
  await page.eval(`void (window.__result = "권한이 없습니다")`);
  await page.click(button, "다시 누르기");
  await page.waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('권한이 없습니다')`, "실패 알림");
  expect(true, "실패하면 화면에 이유를 알림");
}
