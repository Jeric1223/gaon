// 탭 줄의 + 메뉴: 검색, 새 터미널·브라우저·Markdown, 에이전트와 전부터 있던 항목. 임시 HOME만 쓴다.
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

// 화면이 서버와 주고받은 것을 적어 둔다(터미널이 무엇을 띄웠는지).
const RECORD = `(() => {
  globalThis.__sent = []; globalThis.__got = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) {
    if (!this.__heard) { this.__heard = true; this.addEventListener("message", (e) => { try { globalThis.__got.push(JSON.parse(e.data)); } catch {} }); }
    try { globalThis.__sent.push(JSON.parse(d)); } catch {}
    return send.call(this, d);
  };
})()`;

const plus = `document.querySelector('[aria-label="탭 추가"]')`;
const menu = `document.querySelector('[data-slot="popover-content"]')`;
const search = `${menu}?.querySelector('input')`;
const options = `[...(${menu}?.querySelectorAll('[role="option"]') ?? [])]`;
const option = (text: string) => `${options}.find((o) => o.textContent.includes(${JSON.stringify(text)}))`;
const icon = (label: string) => `${menu}?.querySelector('button[aria-label="${label}"]')`;
const dialog = `document.querySelector('[role="dialog"]:not([data-slot="popover-content"])')`;
const button = (text: string) => `[...(${dialog}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === ${JSON.stringify(text)})`;
const settled = `${dialog}?.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`;
const closed = `!${menu} && !document.querySelector('[role="dialog"]') && !document.querySelector('[data-slot="dialog-overlay"]')`;
const tabNamed = (name: string) => `[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.includes(${JSON.stringify(name)}))`;
const selectedTab = `document.querySelector('[role="tab"][aria-selected="true"]')?.textContent`;
const shells = `globalThis.__sent.filter((m) => m.type === "term.open" && m.termId.startsWith("sh-"))`;

const ALT = 1, META = 4, SHIFT = 8;
async function key(page: Page, code: string, vk: number, modifiers = 0, name = code): Promise<void> {
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: name, code, windowsVirtualKeyCode: vk, modifiers });
}

async function openMenu(page: Page): Promise<void> {
  await page.waitFor(closed, "창이 없는 상태");
  // 닫힌 창은 잠시 뒤 초점을 + 단추로 돌려준다. 그보다 먼저 열면 검색칸에서 초점을 가져간다(사람 손보다 빠를 때만).
  await Bun.sleep(100);
  await page.click(plus, "+ 단추");
  await page.waitFor(`document.activeElement === ${search} && ${menu}.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`, "검색칸에 초점");
}

async function find(page: Page, query: string, result: string): Promise<void> {
  await openMenu(page);
  await page.type(query);
  await page.waitFor(`${option(result)}`, `검색 결과 ${result}`);
}

async function ask(page: Page, title: string, text: string, submit: string): Promise<void> {
  await page.waitFor(`${dialog}?.textContent.includes(${JSON.stringify(title)}) && ${settled} && ${dialog}.contains(document.activeElement)`, title);
  await page.type(text);
  await page.click(button(submit), submit);
}

export async function addmenuCheck(run: Run): Promise<void> {
  const home = path.join(run.dir, "home");
  const page = await openApp(run, { serverEnv: { GAON_SMOKE_SEED: "2" }, initScript: RECORD });
  await page.waitFor(composer(0), "입력창", 20_000);
  const work = path.join(await realpath(home), "gaon");
  await writeFile(path.join(work, "findme.txt"), "x\n");
  await mkdir(path.join(home, ".ssh"), { recursive: true });
  await writeFile(path.join(home, ".ssh", "config"), "Host devbox\n  HostName 127.0.0.1\n");

  await openMenu(page);
  expect(true, "열면 검색칸에 초점");
  for (const text of ["Claude", "새 채팅", "새 채팅 (worktree)", "가지 골라 새 채팅 (worktree)", "원격 터미널 (SSH)", "지난 세션을 터미널로", "내 팩 만들기", "스킬 만들기", "에이전트 설정"]) await page.waitFor(option(text), text);
  await page.waitFor(`${menu}.textContent.includes('지난 세션') && ${options}.length > 9`, "지난 세션 목록");
  for (const label of ["새 터미널", "새 브라우저 탭", "새 Markdown"]) await page.waitFor(icon(label), label);
  await key(page, "ArrowRight", 39);
  await page.waitFor(option("새 Claude 터미널"), "Claude 하위 메뉴");
  await page.click(`${menu}.querySelector('[aria-label="원격 터미널 (SSH) 더 보기"]')`, "SSH 펼치기");
  await page.waitFor(option("devbox"), "SSH Host");
  expect(true, "아이콘 세 개, 에이전트, 전부터 있던 항목이 모두 있음");
  await key(page, "Escape", 27);
  await page.waitFor(closed, "Esc로 닫힘");

  await find(page, "findme", "findme.txt");
  await page.enter();
  await page.waitFor(`${closed} && ${selectedTab}?.includes('findme.txt')`, "파일 탭");
  expect(true, "파일을 검색해 Enter로 엶");
  await find(page, "채팅", "새 채팅");
  await key(page, "Escape", 27);
  const chatTitle = await page.eval<string>(`document.querySelector('[role="tab"]').textContent`);
  await find(page, chatTitle, chatTitle);
  await page.enter();
  await page.waitFor(`${closed} && ${selectedTab} === ${JSON.stringify(chatTitle)}`, "열린 탭으로 감");
  expect(true, "열린 탭을 검색해 그 탭으로 감");

  await openMenu(page);
  await page.click(icon("새 터미널"), "새 터미널");
  await page.waitFor(`${selectedTab}?.includes('터미널') && !${selectedTab}.includes('Claude')`, "터미널 탭");
  await page.waitFor(`globalThis.__got.some((m) => m.type === "term.data" && m.data.includes("가짜 터미널: /bin/sh"))`, "셸 실행");
  expect(await page.eval<boolean>(`${shells}.length === 1 && !("agent" in ${shells}[0]) && !document.querySelector('[aria-label="이 세션 보기 방식"]')`), "새 터미널은 Claude가 아닌 로그인 셸이고 채팅 전환 단추가 없음");
  await key(page, "KeyT", 84, ALT | META);
  await page.waitFor(`${shells}.length === 2`, "⌥⌘T");
  expect(true, "⌥⌘T로 터미널");

  await openMenu(page);
  await page.click(icon("새 브라우저 탭"), "새 브라우저 탭");
  await ask(page, "새 브라우저 탭", "example.com", "열기");
  await page.waitFor(`${dialog}.querySelector('[role="alert"]')`, "거부");
  await page.click(button("취소"), "취소");
  await page.waitFor(closed, "창 닫힘");
  await key(page, "KeyB", 66, SHIFT | META);
  await ask(page, "새 브라우저 탭", "4321", "열기");
  await page.waitFor(`${closed} && ${selectedTab}?.includes('localhost:4321')`, "브라우저 탭");
  expect(true, "로컬 주소만 받고 ⇧⌘B와 포트로 브라우저 탭을 엶");
  await find(page, "5999", "http://localhost:5999/");
  await page.enter();
  await page.waitFor(`${closed} && ${selectedTab}?.includes('localhost:5999')`, "검색한 포트");
  expect(true, "검색칸에 포트를 적어 엶");

  await key(page, "KeyN", 78, ALT | META);
  await ask(page, "새 Markdown", "notes", "만들기");
  await page.waitFor(`${closed} && ${selectedTab}?.includes('notes.md')`, "Markdown 탭");
  expect((await readFile(path.join(work, "notes.md"), "utf8")) === "", "⌥⌘N으로 빈 .md를 만들고 파일 탭으로 엶");
  await page.click(`document.querySelector('.cm-content')`, "편집기");
  await key(page, "KeyM", 77, SHIFT | META, "M");
  await page.waitFor(`document.querySelector('.cm-panel-lint')`, "편집기의 진단 창");
  expect(await page.eval<boolean>(`!document.querySelector('[role="dialog"]')`), "편집기의 ⇧⌘M은 원래대로 진단 창을 엶");
  await writeFile(path.join(work, "keep.md"), "남길 글\n");
  await openMenu(page);
  await page.click(icon("새 Markdown"), "새 Markdown");
  await ask(page, "새 Markdown", "keep.md", "만들기");
  await page.waitFor(`${closed} && ${selectedTab}?.includes('keep.md')`, "있던 파일 탭");
  expect((await readFile(path.join(work, "keep.md"), "utf8")) === "남길 글\n", "이미 있으면 덮어쓰지 않고 그 파일을 엶");
  await openMenu(page);
  await page.click(icon("새 Markdown"), "새 Markdown");
  await ask(page, "새 Markdown", "../밖", "만들기");
  await page.waitFor(`${dialog}.querySelector('[role="alert"]')?.textContent.includes('상대 경로')`, "밖 거부");
  expect(true, "워크스페이스 밖은 거부하고 이유를 보임");
  await page.click(button("취소"), "취소");

  // 저장한 배치를 다시 열면 셸 탭은 셸로 뜬다.
  await page.waitFor(closed, "창 닫힘");
  await page.reload();
  await page.waitFor(tabNamed("터미널"), "새로고침 뒤 터미널 탭", 20_000);
  await page.click(tabNamed("터미널"), "터미널 탭");
  await page.waitFor(`${shells}.length >= 1`, "다시 연 셸");
  expect(await page.eval<boolean>(`${shells}.every((m) => !("agent" in m))`), "새로고침 뒤에도 셸 탭은 셸");

  // 채팅 탭으로 옮겨 둔다. 터미널이 뜨자마자 화면을 바꾸면 xterm이 예외를 낸다(TerminalView의 일).
  await page.click(`document.querySelector('[role="tab"]')`, "첫 채팅 탭");
  await openMenu(page);
  await page.click(option("에이전트 설정"), "에이전트 설정");
  await page.waitFor(`document.querySelector('h2')?.textContent === '에이전트' && document.querySelector('[data-slot="settings-nav-item"]')`, "설정 > 에이전트");
  expect(true, "에이전트 설정을 누르면 설정 > 에이전트");
  await page.click(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('앱으로 돌아가기'))`, "앱으로");

  await page.click(`document.querySelector('[aria-label="새 일반 채팅"]')`, "일반 채팅");
  await page.waitFor(`document.querySelector('.chat-empty')?.textContent.includes('대화 전용')`, "일반 채팅 화면", 20_000);
  await openMenu(page);
  const texts = await page.eval<string>(`${menu}.textContent + [...${menu}.querySelectorAll('button[aria-label]')].map((b) => b.ariaLabel).join()`);
  expect(!["새 터미널", "새 Markdown", "worktree", "SSH", "Claude 터미널"].some((x) => texts.includes(x)) && texts.includes("새 브라우저 탭") && texts.includes("새 채팅"), "일반 채팅에는 폴더 도구가 없음");
  await key(page, "Escape", 27);
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}
