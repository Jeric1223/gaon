// 작업 보드: 상태별 열, 여러 프로젝트, 끝 열 20개, PR, gh 실패, 없어진 폴더, 거르기, 카드 열기, 다시 연결. 가짜 gh와 가짜 모델만 쓴다.
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect, idle, say } from "./common";

const board = `document.querySelector('.board-screen')`;
const column = (id: string) => `document.querySelector('.board-columns [data-column="${id}"]')`;
const card = (id: string) => `document.querySelector('[data-card="${id}"]')`;
const inColumn = (col: string, id: string) => `!!${column(col)}?.querySelector('[data-card="${id}"]')`;
const open = `[...document.querySelectorAll('aside.side button')].find((b) => b.textContent.trim() === '작업 보드')`;
const select = `document.querySelector('select[aria-label="프로젝트"]')`;
const SOCKETS = `(() => { const Real = WebSocket; window.__sockets = []; window.__sent = []; window.WebSocket = class extends Real { constructor(...a) { super(...a); window.__sockets.push(this); } send(d) { window.__sent.push(JSON.parse(d).type); super.send(d); } }; })()`;

const pick = (page: Page, name: string) =>
  page.eval(`(() => { const el = ${select}; el.value = [...el.options].find((o) => o.textContent === ${JSON.stringify(name)}).value; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);

export async function boardCheck(run: Run): Promise<void> {
  // 검토 작업 폴더에만 PR이 있고 나머지는 gh가 실패한다.
  const bin = path.join(run.dir, "boardgh");
  await mkdir(bin);
  await writeFile(
    path.join(bin, "gh"),
    `#!/bin/sh\ncase "$PWD" in *board-beta-wt) echo '{"number":12,"title":"t","url":"https://github.com/a/b/pull/12","state":"OPEN","statusCheckRollup":[{"__typename":"CheckRun","name":"ci","status":"COMPLETED","conclusion":"SUCCESS"}]}' ;; *) exit 1 ;; esac\n`,
  );
  await chmod(path.join(bin, "gh"), 0o755);
  const page = await openApp(run, { serverEnv: { GAON_SMOKE_BOARD: "1", PATH: `${bin}:${process.env.PATH}` }, initScript: SOCKETS });
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.click(open, "작업 보드 열기");
  await page.waitFor(card("waiting"), "카드");
  const places = [["scheduled", "scheduled"], ["running", "running"], ["waiting", "waiting"], ["waiting", "paused"], ["review", "review"], ["done", "failed"], ["done", "done21"]] as const;
  for (const [col, id] of places) expect(await page.eval<boolean>(inColumn(col, id)), `${id} 카드는 ${col} 열`);
  expect(await page.eval<boolean>(`${column("done")}.querySelectorAll('[data-card]').length === 20 && !${card("done0")}`), "끝 열은 최근 20개");
  expect(await page.eval<boolean>(`${card("running")}.textContent.includes('board-alpha') && ${card("waiting")}.textContent.includes('board-beta') && ${card("waiting")}.textContent.includes('어느 결제사를 쓸까요?') && ${card("paused")}.textContent.includes('사용량 한도') && ${card("running")}.textContent.includes('$0.50') && ${card("running")}.textContent.includes('1시간 0분')`), "프로젝트·이유·비용·지난 시간");
  await page.waitFor(`${card("review")}.textContent.includes('PR #12 · CI 통과')`, "PR 번호와 CI");
  expect(await page.eval<boolean>(`!${card("running")}.querySelector('.board-pr') && !!${card("scheduled")}`), "gh가 실패해도 보드는 그대로");
  expect(await page.eval<boolean>(`${card("gone")}.textContent.includes('폴더가 없어 열 수 없습니다') && ${card("gone")}.querySelector('.board-open').disabled`), "없어진 폴더의 카드는 열 수 없음");
  expect(await page.eval<boolean>(`document.querySelector('.main-work').inert && !${board}.querySelector('[draggable="true"]')`), "뒤 화면은 잠기고 끌기는 없음");

  await pick(page, "board-alpha");
  await page.waitFor(`${card("running")} && !${card("waiting")} && !${card("review")}`, "프로젝트로 거르기");
  expect(true, "프로젝트로 거르기");
  await pick(page, "모든 프로젝트");

  // 연결이 끊기면 카드를 비우고 다시 붙으면 전체를 다시 받는다.
  await page.eval(`window.__sockets.at(-1).close()`);
  await page.waitFor(`!${card("waiting")} && ${board}.textContent.includes('서버에 연결 중')`, "끊김");
  await page.waitFor(card("waiting"), "다시 연결", 15_000);
  expect(true, "다시 연결되면 전체를 다시 받음");

  await page.click(`${card("review")}.querySelector('.board-open')`, "검토 카드");
  await page.waitFor(`document.querySelector('[role="dialog"]')?.textContent.includes('하위작업')`, "비교·합치기 창");
  expect(true, "검토 카드는 비교·합치기 창을 연다");
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await page.waitFor(`!document.querySelector('[role="dialog"]') && ${board}`, "창 닫기");

  await page.click(`${card("waiting")}.querySelector('.board-open')`, "닫힌 프로젝트의 카드");
  await page.waitFor(`!${board} && document.querySelector('aside.side').textContent.includes('board-beta')`, "프로젝트를 열고 감");
  await page.waitFor(`document.body.textContent.includes('그 목표의 채팅 탭은 닫혀 있습니다')`, "닫힌 채팅 알림");
  expect(true, "닫힌 프로젝트는 열고 가고, 닫힌 채팅은 알림");

  // 응답 중인 일반 채팅은 진행 중에 보이고, 끝나면 빠진다. 카드를 누르면 그 채팅으로 간다.
  await page.waitFor(idle(0), "입력창", 20_000);
  await say(page, 0, "[[stream]] 해 줘");
  await page.click(open, "작업 보드 열기");
  const chat = `[...(${column("running")}?.querySelectorAll('[data-card^="chat:"]') ?? [])][0]`;
  await page.waitFor(chat, "응답 중인 채팅 카드");
  await page.click(`${chat}.querySelector('.board-open')`, "채팅 카드");
  await page.waitFor(`!${board} && document.querySelector('.pane-body').textContent.includes('[[stream]] 해 줘')`, "그 채팅으로");
  expect(true, "카드를 누르면 그 채팅으로");
  await page.click(open, "작업 보드 열기");
  await page.waitFor(`${column("running")} && !${chat}`, "응답이 끝나면 빠짐", 15_000);
  expect(true, "상태가 바뀌면 바로 옮겨짐");

  // 탭을 닫은 목표의 카드를 누르면 그 채팅 탭을 되살린다.
  const tabs = `document.querySelectorAll('.pane [role="tab"], [role="tab"]')`;
  await page.click(`document.querySelector('[aria-label="작업 보드 닫기"]')`, "보드 닫기");
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "t", code: "KeyT", windowsVirtualKeyCode: 84, modifiers: 4 });
  await page.waitFor(`${tabs}.length >= 2 && ${composer(0)} && !document.querySelector('.pane-body').textContent.includes('[[stream]]')`, "새 탭");
  await page.click(composer(0), "입력창");
  await page.type("/goal 닫을 탭의 목표");
  await page.enter();
  await page.click(`[...document.querySelectorAll('.goal-start button')].find((b) => b.textContent.trim() === '시작')`, "목표 시작");
  await page.waitFor(`document.querySelector('.goal-bar')?.textContent.includes('완료')`, "목표 완료", 20_000);
  const count = await page.eval<number>(`${tabs}.length`);
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "w", code: "KeyW", windowsVirtualKeyCode: 87, modifiers: 4 });
  await page.waitFor(`${tabs}.length === ${count - 1}`, "탭 닫기");
  await page.click(open, "작업 보드 열기");
  const closed = `[...(${column("done")}?.querySelectorAll('[data-card]') ?? [])].find((c) => c.textContent.includes('닫을 탭의 목표'))`;
  await page.waitFor(closed, "끝난 목표 카드");
  await page.click(`${closed}.querySelector('.board-open')`, "닫은 탭의 카드");
  await page.waitFor(`!${board} && ${tabs}.length === ${count} && document.querySelector('.pane-body').textContent.includes('닫을 탭의 목표')`, "닫은 탭을 되살림");
  expect(true, "닫은 채팅 탭은 되살려서 감");
  await page.click(open, "작업 보드 열기");
  await page.waitFor(card("waiting"), "카드");

  // 닫은 뒤에는 읽지 않는다(PR 조회도 이때만 돈다).
  await page.click(`document.querySelector('[aria-label="작업 보드 닫기"]')`, "보드 닫기");
  await page.waitFor(`!${board}`, "닫힘");
  await page.eval(`void (window.__sent.length = 0)`);
  await new Promise((r) => setTimeout(r, 2500));
  expect(await page.eval<boolean>(`!window.__sent.includes('board.read')`), "닫은 뒤에는 보드를 읽지 않음");
}
