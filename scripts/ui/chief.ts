// 설정 → 비서: 연 폴더가 프로젝트로 보이고, 저장한 목표 상한이 기존 목표 모드의 시작을 막으며 이유와 바꾸는 곳을 보여 준다.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const nav = `[...document.querySelectorAll('[data-slot="settings-nav-item"]')].find((b) => b.textContent === '비서')`;
const field = (label: string) => `document.querySelector('[aria-label="${label}"]')`;
const button = (label: string) => `[...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(label)})`;
const back = `[...document.querySelectorAll('button')].find((b) => b.textContent === '앱으로 돌아가기')`;

async function openSettings(page: Page): Promise<void> {
  await page.click(`document.querySelector('.settings-link')`, "설정");
  await page.click(nav, "비서");
  await page.waitFor(`${field("하루 비용 상한")}?.value`, "상한");
}
async function fill(page: Page, element: string, text: string): Promise<void> {
  await page.click(element, "입력 칸");
  await page.eval(`void ${element}.select()`);
  await page.type(text);
}

export async function chiefCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  const saved = async (name: string) => JSON.parse(await readFile(path.join(run.dir, "home", ".gaon", "chief", name), "utf8"));

  await openSettings(page);
  expect((await page.eval<string>(`${field("동시에 도는 목표")}.value + ',' + ${field("하루 비용 상한")}.value`)) === "3,20", "기본 상한은 동시 3개, 하루 $20");
  await page.waitFor(field("gaon 설명"), "프로젝트");
  expect(true, "연 폴더가 프로젝트 목록에 보임");
  await fill(page, field("gaon 설명"), "가게 앱");
  await page.enter();
  await page.waitFor(`${field("gaon 설명")}.value === '가게 앱'`, "설명");
  await fill(page, field("하루 비용 상한"), "1");
  await page.click(button("상한 저장"), "상한 저장");
  await page.waitFor(`${button("상한 저장")}.disabled`, "저장됨");
  expect((await saved("limits.json")).dailyUsd === 1 && (await saved("projects.json"))[0].description === "가게 앱", "저장한 상한과 설명이 파일에 남음");

  await page.click(back, "돌아가기");
  await page.waitFor(composer(0), "채팅");
  await page.click(composer(0), "입력창");
  await page.type("/goal 점검 목표");
  await page.enter();
  const start = `document.querySelector('.goal-start')`;
  await page.waitFor(start, "목표 시작 상자");
  await fill(page, `[...${start}.querySelectorAll('label')].find((l) => l.textContent.startsWith('비용 상한')).querySelector('input')`, "5");
  await page.click(`[...${start}.querySelectorAll('button')].find((b) => b.textContent === '시작')`, "시작");
  await page.waitFor(`[...document.querySelectorAll('.notice')].some((n) => n.textContent.includes('남은 금액($1)') && n.textContent.includes('설정 → 비서') && n.checkVisibility())`, "거부 이유");
  expect(!(await page.eval<boolean>(`!!document.querySelector('.goal-bar')`)), "상한에 막히면 목표를 만들지 않고 이유와 바꾸는 곳을 보여 줌");

  await openSettings(page);
  await page.click(field("gaon 빼기"), "빼기");
  await page.waitFor(`!${field("gaon 설명")}`, "목록에서 빠짐");
  expect((await saved("projects.json")).length === 0, "뺀 프로젝트는 파일에서도 빠짐");
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}
