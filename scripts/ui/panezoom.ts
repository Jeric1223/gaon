// 탭별 확대·축소: 초점이 있는 터미널·채팅만 바뀌고, 새로 읽어도 남는다. 뒤에서 Electron 메뉴·단축키도 본다.
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";
import { runElectron } from "./electron";

const RECORD = `(() => {
  globalThis.__sent = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) { try { globalThis.__sent.push(JSON.parse(d)); globalThis.__ws = this; } catch {} return send.call(this, d); };
})()`;

const META = 4, ALT = 1, CTRL = 2;
async function key(page: Page, code: string, vk: number, modifiers = META): Promise<void> {
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: code, code, windowsVirtualKeyCode: vk, modifiers });
}
const bigger = (page: Page) => key(page, "Equal", 187);
const smaller = (page: Page) => key(page, "Minus", 189);
const reset = (page: Page) => key(page, "Digit0", 48);
const times = async (n: number, f: () => Promise<void>) => {
  for (let i = 0; i < n; i++) await f();
};

const tabs = (name: string) => `[...document.querySelectorAll('[role="tab"]')].filter((t) => t.textContent.includes(${JSON.stringify(name)}))`;
const terms = `[...document.querySelectorAll('.term-wrap')]`;
const termIn = (n: number) => `document.querySelectorAll('.pane-leaf')[${n}].querySelector('.term-wrap')`;
const size = (el: string) => `((${el}).dataset.zoomSize ?? "")`;
const chatZoom = `(document.querySelector('.messages').style.zoom || "1") + "/" + (document.querySelector('.composer').style.zoom || "1")`;
const resizes = `globalThis.__sent.filter((m) => m.type === "term.resize")`;
const stored = `JSON.parse(localStorage.getItem("gaon.zoom") ?? '{"state":{"values":{}}}').state.values`;

const leaf = (mark: string) => `document.querySelector('.pane-leaf[data-mark="${mark}"]')`;
const markLeaf = (page: Page, pick: string, mark: string) => page.eval(`(() => { document.querySelectorAll('[data-mark="${mark}"]').forEach((l) => delete l.dataset.mark); (${pick}).dataset.mark = "${mark}"; })()`);
const lastLeaf = `[...document.querySelectorAll('.pane-leaf')].at(-1)`;

/** from 칸의 켜진 탭을 끌어 to 칸 본문의 가운데(옮기기)나 오른쪽 가장자리(새 칸)에 놓는다. */
async function dragTab(page: Page, from: string, to: string, zone: "center" | "right"): Promise<void> {
  await page.eval(`(() => { globalThis.__dt = new DataTransfer(); ${from}.querySelector('[role="tab"][aria-selected="true"]').parentElement.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: __dt })); })()`);
  await page.waitFor(`${to}.querySelector('.pane-drop')`, "놓을 자리");
  const fire = (type: string) => page.eval(`(() => { const d = ${to}.querySelector('.pane-drop'); const r = d.getBoundingClientRect(); d.dispatchEvent(new DragEvent("${type}", { bubbles: true, cancelable: true, dataTransfer: __dt, clientX: r.x + r.width * ${zone === "right" ? 0.95 : 0.5}, clientY: r.y + r.height / 2 })); })()`);
  await fire("dragover");
  await page.waitFor(`${to}.querySelector('.pane-drop-hint')`, "놓을 자리 강조");
  await fire("drop");
  await page.waitFor(`!document.querySelector('.pane-drop')`, "끌기 끝");
}

async function keepsSize(page: Page, kind: "term" | "chat"): Promise<void> {
  const name = kind === "term" ? "터미널" : "채팅";
  // 새 탭을 만들어 키운다.
  await markLeaf(page, lastLeaf, "a");
  await page.click(`${leaf("a")}.querySelector('[role="tab"][aria-selected="true"]') ?? ${leaf("a")}.querySelector('.pane-empty')`, "칸 고르기");
  if (kind === "term") await key(page, "KeyT", 84, ALT | META);
  else await key(page, "KeyT", 84);
  const body = kind === "term" ? ".term-wrap" : ".composer";
  await page.waitFor(`${leaf("a")}.querySelector('${body}')`, `새 ${name}`);
  await page.click(`${leaf("a")}.querySelector('${kind === "term" ? ".xterm-screen" : ".composer textarea:not(:disabled)"}')`, name);
  await times(3, () => bigger(page));
  const id = await page.eval<string>(`${leaf("a")}.querySelector('${body}').dataset.${kind === "term" ? "zoomTerm" : "zoomChat"}`);
  const value = kind === "term" ? `.dataset.zoomSize` : `.style.zoom`;
  const el = (mark: string) => `[...${leaf(mark)}.querySelectorAll('${body}')].find((x) => x.dataset.${kind === "term" ? "zoomTerm" : "zoomChat"} === ${JSON.stringify(id)})`;
  await page.waitFor(`${el("a")}?${value}`, `${name} 키움`);
  const want = JSON.stringify(await page.eval<string>(`${el("a")}${value}`));
  const same = (mark: string) => `${el(mark)}?${value} === ${want}`;

  await page.click(`${leaf("a")}.querySelector('[aria-label="오른쪽으로 나누기"]')`, "나누기");
  await markLeaf(page, lastLeaf, "b");
  await page.waitFor(same("a"), `${name}: 칸을 나눠도 크기 유지`);
  await dragTab(page, leaf("a"), leaf("b"), "center");
  await page.waitFor(same("b"), `${name}: 다른 칸으로 옮겨도 크기 유지`);
  // 가장자리에 놓아 새 칸으로 떼어 낸다(같은 칸에 탭이 하나면 안 나뉘므로 원래 칸에 놓는다).
  await markLeaf(page, `[...document.querySelectorAll('.pane-leaf')].find((l) => l !== ${leaf("b")})`, "c");
  const panes = await page.eval<number>(`document.querySelectorAll('.pane-leaf').length`);
  await dragTab(page, leaf("b"), leaf("c"), "right");
  await page.waitFor(`document.querySelectorAll('.pane-leaf').length >= ${panes}`, "떼어 낸 칸");
  await markLeaf(page, `[...document.querySelectorAll('.pane-leaf')].find((l) => [...l.querySelectorAll('${body}')].some((x) => x.dataset.${kind === "term" ? "zoomTerm" : "zoomChat"} === ${JSON.stringify(id)}))`, "d");
  await page.waitFor(same("d"), `${name}: 가장자리에 떼어 새 칸을 만들어도 크기 유지`);
  expect(await page.eval<boolean>(`${leaf("d")} !== ${leaf("b")}`), `${name}: 나누고 옮겨도 크기 유지`);
}

export async function panezoomCheck(run: Run): Promise<void> {
  const page = await openApp(run, { initScript: RECORD });
  await page.waitFor(composer(0), "입력창", 20_000);

  // 채팅 두 개: 하나를 키워도 다른 하나는 그대로.
  await key(page, "KeyT", 84);
  await page.waitFor(`document.querySelectorAll('[role="tab"]').length === 2 && ${composer(0)}`, "두 번째 채팅");
  await page.click(composer(0), "입력창");
  await bigger(page);
  await page.waitFor(`${chatZoom} === "1.1/1.1" && document.querySelector('[data-slot="zoom-flash"]')?.textContent === "110%"`, "채팅 110%");
  await page.click(`document.querySelectorAll('[role="tab"]')[0]`, "첫 채팅");
  await page.waitFor(`${chatZoom} === "1/1"`, "다른 채팅은 그대로");
  await page.click(`document.querySelector('.messages')`, "대화");
  await times(12, () => bigger(page));
  await page.waitFor(`${chatZoom} === "2/2"`, "최대 200%");
  await times(15, () => smaller(page));
  await page.waitFor(`${chatZoom} === "0.7/0.7"`, "최소 70%");
  await reset(page);
  await page.waitFor(`${chatZoom} === "1/1"`, "⌘0");
  expect(true, "대화·입력창만 10%씩 70~200%, 다른 채팅은 그대로, ⌘0 복귀");
  expect(await page.eval<boolean>(`!document.querySelector('[role="tablist"]').closest('[style*="zoom"]')`), "탭 줄은 커지지 않음");

  // 맨 아래를 보던 채팅은 키워도 맨 아래를 본다.
  await page.click(composer(0), "입력창");
  await times(4, async () => {
    await page.type("표를 보여 줘");
    await page.enter();
    await page.waitFor(`!document.querySelector('.activity') && ${composer(0)}.value === ""`, "답");
  });
  const atBottom = `(() => { const m = document.querySelector('.messages'); return m.scrollHeight - m.scrollTop - m.clientHeight < 4; })()`;
  await times(5, () => bigger(page));
  await page.waitFor(`document.querySelector('.messages').scrollHeight > document.querySelector('.messages').clientHeight && ${atBottom}`, "맨 아래 따라가기");
  await times(3, () => smaller(page));
  await page.waitFor(atBottom, "줄여도 맨 아래");
  expect(true, "맨 아래를 보고 있으면 크기를 바꿔도 맨 아래");

  // 터미널 두 개를 나란히 놓는다.
  await key(page, "KeyT", 84, ALT | META);
  await page.waitFor(`${terms}.length === 1`, "첫 터미널");
  await page.click(`document.querySelector('[aria-label="오른쪽으로 나누기"]')`, "나누기");
  await key(page, "KeyT", 84, ALT | META);
  await page.waitFor(`${terms}.length === 2`, "둘째 터미널");
  await page.click(`${termIn(1)}.querySelector('.xterm-screen')`, "둘째 터미널");
  const before = await page.eval<number>(`${resizes}.length`);
  await times(3, () => bigger(page));
  await page.waitFor(`${size(termIn(1))} === "15" && ${size(termIn(0))} === ""`, "한 터미널만 15px");
  await page.waitFor(`${resizes}.length > ${before}`, "term.resize");
  const last = await page.eval<{ termId: string; cols: number }>(`${resizes}.at(-1)`);
  expect(last.cols > 0, "터미널 하나만 1px씩 커지고 term.resize를 보냄");
  await times(30, () => bigger(page));
  await page.waitFor(`${size(termIn(1))} === "32"`, "최대 32");
  await times(30, () => smaller(page));
  await page.waitFor(`${size(termIn(1))} === "8"`, "최소 8");
  await reset(page);
  await page.waitFor(`${size(termIn(1))} === ""`, "⌘0");
  expect(true, "터미널 8~32px, ⌘0은 기본 크기");
  await times(2, () => bigger(page));

  expect(Object.values(await page.eval<Record<string, number>>(stored)).includes(14), "바꾼 크기를 저장");
  // iTerm 프로필이 늦게 온 것처럼 서버 메시지를 넣는다. 직접 바꾼 터미널은 칸 수가 그대로고, 다른 터미널만 다시 맞춘다.
  const [plain, zoomed] = await page.eval<string[]>(`${terms}.map((t) => t.dataset.zoomTerm)`);
  const mark = await page.eval<number>(`${resizes}.length`);
  await page.eval(`globalThis.__ws.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "term.profile", profile: { fontSize: 20, theme: {} } }) }))`);
  await page.waitFor(`${resizes}.slice(${mark}).some((m) => m.termId === ${JSON.stringify(plain)})`, "기본 터미널은 프로필 크기로");
  expect(await page.eval<boolean>(`!${resizes}.slice(${mark}).some((m) => m.termId === ${JSON.stringify(zoomed)}) && ${size(termIn(1))} === "14"`), "늦게 온 iTerm 프로필이 직접 바꾼 크기를 덮지 않음");

  // 하단 패널의 칸.
  await key(page, "Backquote", 192, CTRL);
  await page.waitFor(`document.querySelector('.term-panel .xterm-screen')`, "하단 패널");
  await page.click(`document.querySelector('.term-panel .xterm-screen')`, "패널 터미널");
  const n = await page.eval<number>(`Object.keys(${stored}).length`);
  await bigger(page);
  await page.waitFor(`${size(`document.querySelector('.term-panel .term-wrap')`)} === "21" && Object.keys(${stored}).length === ${n + 1}`, "패널 칸만 21px");
  await page.click(`document.querySelector('.term-panel [aria-label="이 칸 닫기"]')`, "패널 칸 닫기");
  await page.waitFor(`Object.keys(${stored}).length === ${n}`, "닫은 칸 값 삭제");
  expect(true, "하단 패널의 칸도 따로 커지고, 닫으면 값을 지움");

  // 새로 읽어도 유지.
  await page.click(`${tabs("채팅")}[0] ?? document.querySelector('[role="tab"]')`, "채팅 탭");
  await page.click(`document.querySelector('.messages')`, "대화");
  await bigger(page);
  const kept = await page.eval<string>(chatZoom);
  await page.reload();
  await page.waitFor(`document.querySelector('.messages') && ${chatZoom} === ${JSON.stringify(kept)}`, "새로고침 뒤 채팅 크기", 20_000);
  await page.waitFor(`${terms}.some((t) => t.dataset.zoomSize === "14")`, "새로고침 뒤 터미널 크기");
  expect(true, "새로 읽어도 채팅·터미널 크기 유지");

  // 같은 세션의 채팅 보기와 터미널 보기는 크기를 따로 기억한다.
  const view = (name: string) => `[...document.querySelectorAll('.pane-leaf')[0].querySelectorAll('[data-slot="view-option"]')].find((b) => b.textContent === "${name}")`;
  const first = `document.querySelectorAll('.pane-leaf')[0]`;
  await page.eval(`(window.confirm = () => true)`);
  await page.click(view("터미널"), "터미널 보기");
  await page.waitFor(`${first}.querySelector('.term-wrap .xterm-screen')`, "세션 터미널");
  await page.click(`${first}.querySelector('.term-wrap .xterm-screen')`, "세션 터미널");
  await reset(page);
  await smaller(page);
  await page.waitFor(`${size(termIn(0))} === "11"`, "터미널 보기 11px");
  await page.click(view("채팅"), "채팅 보기");
  await page.waitFor(`document.querySelector('.messages') && ${chatZoom} === ${JSON.stringify(kept)}`, "채팅 크기 그대로");
  await page.click(view("터미널"), "터미널 보기");
  await page.waitFor(`${first}.querySelector('.term-wrap') && ${size(termIn(0))} === "11"`, "터미널 크기 그대로");
  await page.click(view("채팅"), "채팅 보기");
  await page.waitFor(`document.querySelector('.messages')`, "채팅");
  expect(true, "채팅 보기와 터미널 보기의 크기를 각각 기억");
  // 채팅을 닫으면 그 채팅의 두 값이 모두 지워진다.
  const values = await page.eval<number>(`Object.keys(${stored}).length`);
  await page.click(`${first}.querySelector('[role="tab"][aria-selected="true"]').parentElement.querySelector('[aria-label$="닫기"]')`, "채팅 닫기");
  await page.waitFor(`Object.keys(${stored}).length === ${values - 2}`, "닫은 채팅 값 삭제");
  expect(true, "닫은 채팅의 값은 지움");

  // 앱 전체 몫: 초점이 밖이면 화면이 키를 가로채지 않는다.
  await page.eval(`(document.activeElement.blur(), globalThis.__prevented = null, addEventListener("keydown", (e) => (globalThis.__prevented = e.defaultPrevented)))`);
  const all = await page.eval<string>(`JSON.stringify(${stored})`);
  await bigger(page);
  expect(await page.eval<boolean>(`globalThis.__prevented === false && JSON.stringify(${stored}) === ${JSON.stringify(all)}`), "그 밖에 초점이 있으면 손대지 않음");

  // 닫은 탭의 값은 지운다.
  const count = await page.eval<number>(`Object.keys(${stored}).length`);
  await page.click(`${terms}.find((t) => t.dataset.zoomSize === "14").closest('.pane-leaf').querySelector('[aria-label="터미널 닫기"]')`, "터미널 닫기");
  await page.waitFor(`Object.keys(${stored}).length === ${count - 1}`, "닫은 터미널 값 삭제");
  expect(true, "닫은 탭의 값은 지움");

  // 터미널을 띄우자마자 닫거나 가려도 예외가 없다(xterm).
  await page.click(`document.querySelector('[aria-label="오른쪽으로 나누기"]')`, "나누기");
  await page.eval(`(() => { const leaf = [...document.querySelectorAll('.pane-leaf')].at(-1); leaf.dataset.probe = "1"; })()`);
  await key(page, "KeyT", 84, ALT | META);
  await page.waitFor(`document.querySelector('.pane-leaf[data-probe] .term-wrap')`, "터미널");
  await page.click(`document.querySelector('.pane-leaf[data-probe] [aria-label="탭 추가"]')`, "+");
  await page.click(`[...document.querySelectorAll('[role="option"]')].find((o) => o.textContent === "새 채팅")`, "새 채팅");
  await page.waitFor(`document.querySelector('.pane-leaf[data-probe] .composer')`, "채팅");
  // React가 화면을 그릴 틈(마이크로태스크)만 주고 바로 옮긴다. xterm의 예약된 일보다 먼저 닫힌다.
  await page.eval(`(async () => { const t = [...document.querySelectorAll('.pane-leaf[data-probe] [role="tab"]')]; for (let i = 0; i < 6; i++) { t[i % 2].click(); for (let j = 0; j < 5; j++) await null; } })()`);
  await Bun.sleep(500);
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);

  // 크기를 바꾼 탭을 다른 칸으로 옮기거나 칸을 나눠도 크기는 탭을 따라간다.
  await keepsSize(page, "term");
  await keepsSize(page, "chat");
  expect(page.errors.length === 0, `옮긴 뒤에도 페이지 예외 없음 ${page.errors.join()}`);

  await runElectron(run, "scripts/electron/zoomMain.ts", { GAON_CHECK_URL: await page.eval<string>("location.href") });
}
