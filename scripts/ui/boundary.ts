// 화면 일부에서 예외가 나도 나머지가 살아 있는지 확인한다.
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect, idle, pane, say } from "./common";

const config = path.join(import.meta.dirname, "vite.crash.ts");
const alertIn = (scope: string) => `${scope}?.querySelector('[role="alert"][data-slot="error-boundary"]')`;
const retry = (scope: string) => `[...(${alertIn(scope)}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === '다시 열기')`;
const setCrash = (page: Page, v: string) => page.eval(`void (globalThis.__gaonCrash = ${JSON.stringify(v)}, globalThis.__gaonThrows = 0)`);
const throws = (page: Page) => page.eval<number>("globalThis.__gaonThrows ?? 0");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function start(run: Run): Promise<Page> {
  const page = await openApp(run, { viteConfig: config });
  await page.waitFor(composer(0), "첫 채팅의 입력창", 20_000);
  return page;
}

export async function paneCheck(run: Run): Promise<void> {
  const page = await start(run);
  await say(page, 0, "왼쪽 첫 글");
  await page.waitFor(idle(0), "왼쪽 답");
  await page.click(`document.querySelector('[aria-label="오른쪽으로 나누기"]')`, "칸 나누기");
  await page.click(`[...document.querySelectorAll('.pane-empty button')].find((b) => b.textContent === '새 채팅')`, "빈 칸의 새 채팅");
  await page.waitFor(composer(1), "오른쪽 채팅 입력창");

  await setCrash(page, "chat");
  await say(page, 1, "[[crash]] 예외를 내 줘").catch(() => {});
  await page.waitFor(alertIn(pane(1)), "오른쪽 칸의 오류 화면");
  expect(true, "예외가 난 칸에 오류 화면");
  expect(await page.eval<boolean>(`!${alertIn(pane(0))} && !!${composer(0)}`), "다른 칸은 그대로");
  expect(await page.eval<boolean>(`document.querySelectorAll('[role="tab"]').length === 2 && !!document.querySelector('aside.side [data-slot="ws-row"], aside.side .item')`), "탭과 사이드바는 그대로");
  await say(page, 0, "왼쪽 둘째 글");
  await page.waitFor(`${idle(0)} && ${pane(0)}.querySelectorAll('.md-table').length === 2`, "왼쪽에서 전송 뒤 답");
  expect(true, "다른 칸에서 입력·전송·답 받기");

  await page.eval("void (globalThis.__gaonThrows = 0)");
  await page.click(retry(pane(1)), "다시 열기(예외가 계속되는 상태)");
  await page.waitFor(`globalThis.__gaonThrows > 0 && ${alertIn(pane(1))}`, "다시 오류 화면");
  const first = await throws(page);
  await sleep(1000);
  const later = await throws(page);
  expect(later === first && first <= 4, `예외가 계속되면 오류 화면으로 돌아오고 반복하지 않음 (다시 열기 1번에 예외 ${first}번, 1초 뒤 ${later}번)`);

  await setCrash(page, "");
  await page.click(retry(pane(1)), "다시 열기");
  await page.waitFor(`!${alertIn(pane(1))} && ${composer(1)} && ${pane(1)}.textContent.includes('[[crash]] 답')`, "오른쪽 칸 회복");
  expect(true, "다시 열기로 그 칸이 대화와 함께 회복");
}

export async function outsideCheck(run: Run): Promise<void> {
  const page = await start(run);
  for (const [crash, scope, name, text] of [
    ["sidebar", `document.querySelector('aside.side')`, "사이드바", "사이드바 점검"],
    ["statusbar", `document.querySelector('[data-region="statusbar"]')`, "상태 표시줄", "상태 점검"],
  ] as const) {
    await setCrash(page, crash);
    // 글을 보내 화면을 다시 그리게 한다.
    await say(page, 0, text);
    await page.waitFor(alertIn(scope), `${name} 오류 화면`);
    await page.waitFor(idle(0), `${name}가 죽은 동안의 답`);
    expect(true, `${name} 예외: 그 자리만 오류 화면, 채팅은 전송·답 받기 가능`);
    await setCrash(page, "");
    await page.click(retry(scope), `${name} 다시 열기`);
    await page.waitFor(`!${alertIn(scope)}`, `${name} 회복`);
    expect(true, `${name} 다시 열기로 회복`);
  }
  for (const [crash, button, name] of [["git", "Git 변경", "Git 패널"], ["files", "파일", "파일 패널"]] as const) {
    await setCrash(page, crash);
    await page.click(`document.querySelector('nav.rail [aria-label="${button}"]')`, `${name} 버튼`);
    await page.waitFor(alertIn("document"), `${name} 오류 화면`);
    await page.click(`[...document.querySelectorAll('[data-slot="error-boundary"] button')].find((b) => b.textContent === '닫기')`, `${name} 닫기`);
    await page.waitFor(`!${alertIn("document")} && ${composer(0)}`, `${name} 닫고 채팅`);
    expect(true, `${name} 예외: 패널 자리만 오류 화면, 닫을 수 있음`);
  }
  for (const [crash, name] of [["dialog", "대화상자"], ["layout", "바깥 틀(마지막 방어선)"]] as const) {
    await setCrash(page, crash);
    await say(page, 0, `${name} 점검`).catch(() => {});
    await page.waitFor(alertIn("document"), `${name} 오류 화면`);
    if (crash === "dialog") expect(await page.eval<boolean>(`!!${composer(0)}`), `${name} 예외: 채팅은 그대로`);
    await setCrash(page, "");
    await page.click(retry("document"), `${name} 다시 열기`);
    await page.waitFor(`!${alertIn("document")} && ${composer(0)}`, `${name} 회복`);
    expect(true, `${name} 예외: 흰 화면 없이 다시 열기로 회복`);
  }
  await setCrash(page, "settings");
  await page.click(`document.querySelector('.settings-link')`, "설정 버튼");
  await page.waitFor(alertIn("document"), "설정 오류 화면");
  await page.click(`[...document.querySelectorAll('[data-slot="error-boundary"] button')].find((b) => b.textContent === '닫기')`, "설정 닫기");
  await page.waitFor(composer(0), "설정을 닫고 채팅으로");
  expect(true, "설정 예외: 오류 화면에서 닫고 채팅으로 돌아감");
}
