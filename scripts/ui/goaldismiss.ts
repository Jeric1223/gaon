// 끝난 목표·분업 띠를 닫으면 다른 채팅에 갔다 오거나 새로 읽어도 다시 뜨지 않는지, 기록에서 다시 여는지.
// 임시 저장소와 가짜 비서만 쓴다.
import { execFileSync } from "node:child_process";
import { realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

/** 서버에서 받은 메시지 종류를 적는다. "띠가 없음"은 목록을 받은 뒤에 봐야 뜻이 있다. */
const RECORD = `(() => {
  globalThis.__got = [];
  globalThis.__waiting = [];
  const seen = new WeakSet();
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) {
    if (!seen.has(this)) { seen.add(this); this.addEventListener("message", (e) => { try { const m = JSON.parse(e.data); globalThis.__got.push(m.type); if (m.type === "goal.update" && m.goal.status === "waiting-user") globalThis.__waiting.push(m.goal.id); } catch {} }); }
    return send.call(this, d);
  };
})()`;

const goalBar = `document.querySelector('.goal-bar:not(.squad-bar)')`;
const squadBar = `document.querySelector('.squad-bar')`;
const box = `document.querySelector('.goal-start')`;
const labelled = (scope: string, label: string) => `${scope}?.querySelector('[aria-label=${JSON.stringify(label)}]')`;
const button = (scope: string, text: string) => `[...(${scope}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === ${JSON.stringify(text)})`;
const tabs = `document.querySelectorAll('[role="tab"]')`;
const tab = (n: number) => `${tabs}[${n}]`;
/** 기록에서 그 글의 닫은 띠를 다시 여는 단추. */
const reopen = (text: string) => `[...document.querySelectorAll('.closed-bars li')].find((li) => li.textContent.includes(${JSON.stringify(text)}))?.querySelector('button')`;

async function ready(page: Page): Promise<void> {
  await page.waitFor(`${composer(0)} && globalThis.__got.includes("goal.list") && globalThis.__got.includes("squad.list")`, "목표·분업 목록", 20_000);
  await Bun.sleep(150);
}

async function gone(page: Page, bar: string, what: string): Promise<void> {
  expect(await page.eval<boolean>(`!${bar}`), what);
}

async function goTo(page: Page, n: number): Promise<void> {
  await page.click(tab(n), `${n + 1}번 탭`);
  await page.waitFor(`${tab(n)}.getAttribute('aria-selected') === 'true' && ${composer(0)}`, `${n + 1}번 탭 전환`);
}

async function newTab(page: Page): Promise<number> {
  const n = await page.eval<number>(`${tabs}.length`);
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "t", code: "KeyT", windowsVirtualKeyCode: 84, modifiers: 4 });
  await page.waitFor(`${tabs}.length === ${n + 1} && ${composer(0)}`, "⌘T");
  return n;
}

async function type(page: Page, text: string): Promise<void> {
  await page.click(composer(0), "입력창");
  await page.type(text);
  await page.enter();
}

async function goal(page: Page, text: string): Promise<void> {
  await type(page, `/goal ${text}`);
  await page.click(button(box, "시작"), "시작");
  await page.waitFor(`${goalBar}?.textContent.includes(${JSON.stringify(text)})`, `목표 띠: ${text}`, 20_000);
}

async function split(page: Page, text: string): Promise<void> {
  await type(page, `/goal ${text}`);
  await page.waitFor(`${box}?.textContent.includes('오늘 남은 금액')`, "남은 금액");
  await page.click(`${box}.querySelector('input[type="checkbox"]')`, "분업");
  await page.click(button(box, "나누기"), "나누기");
  await page.waitFor(`${squadBar}?.textContent.includes(${JSON.stringify(text)}) && ${squadBar}.querySelector('.squad-approve')`, `승인 목록: ${text}`, 20_000);
}

/** /goal 상자의 지난 목표 기록을 펼쳐 닫은 것을 다시 연다. */
async function fromHistory(page: Page, text: string): Promise<void> {
  if (!(await page.eval<boolean>(`!!${box}`))) await type(page, "/goal 기록 보기");
  // 남은 금액은 서버의 답이 와야 나타나 기록을 밀어낸다. 그 전에 누르면 단추를 벗어난다.
  await page.waitFor(`${box}?.textContent.includes('오늘 남은 금액')`, "남은 금액");
  const history = `document.querySelector('.composer details')`;
  await page.waitFor(history, "지난 목표 기록");
  if (!(await page.eval<boolean>(`${history}.open`))) await page.click(`${history}.querySelector('summary')`, "기록 펼치기");
  await page.click(reopen(text), `${text} 다시 열기`);
}

async function cancelBox(page: Page): Promise<void> {
  if (await page.eval<boolean>(`!!${box}`)) await page.click(button(box, "취소"), "취소");
  await page.waitFor(`!${box}`, "설정 상자 닫힘");
}

export async function goaldismissCheck(run: Run): Promise<void> {
  const page = await openApp(run, { initScript: RECORD });
  await page.waitFor(composer(0), "입력창", 20_000);
  const home = path.join(await realpath(run.dir), "home");
  const work = path.join(home, "gaon");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: work, env: { PATH: process.env.PATH, HOME: home }, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "t");
  git("config", "user.email", "t@t");
  await writeFile(path.join(work, "a.txt"), "a\n");
  git("add", "a.txt");
  git("commit", "-qm", "init");

  // 목표 띠.
  const close = labelled(goalBar, "닫기");
  await goal(page, "첫 목표");
  await page.waitFor(close, "끝난 목표는 닫을 수 있음", 20_000);
  await page.click(close, "목표 닫기");
  await page.waitFor(`!${goalBar}`, "목표 띠 닫힘");
  const other = await newTab(page);
  await goTo(page, 0);
  await gone(page, goalBar, "닫은 목표는 다른 채팅에 갔다 와도 안 뜸");
  await page.reload();
  await ready(page);
  await goTo(page, 0);
  await gone(page, goalBar, "닫은 목표는 새로 읽어도 안 뜸");
  await goTo(page, other);
  await fromHistory(page, "첫 목표");
  await page.waitFor(`${goalBar}?.textContent.includes('첫 목표') && ${tab(0)}.getAttribute('aria-selected') === 'true'`, "다시 열기");
  expect(true, "다른 채팅의 기록에서 다시 열면 그 채팅으로 가서 뜸");
  await page.click(close, "다시 닫기");
  await goal(page, "[[ask]] 물어보는 목표");
  await page.waitFor(`${goalBar}.textContent.includes('답 대기')`, "답 대기", 20_000);
  expect(await page.eval<boolean>(`!${close}`), "새 목표는 뜨고, 답을 기다리는 목표는 닫을 수 없음");
  await page.click(labelled(goalBar, "일시정지"), "일시정지");
  await page.waitFor(`${goalBar}.textContent.includes('일시정지') && ${labelled(goalBar, "재개")}`, "일시정지");
  expect(await page.eval<boolean>(`!${close}`), "일시정지한 목표는 닫을 수 없음");
  await page.click(labelled(goalBar, "중단"), "중단");
  await page.waitFor(close, "중단한 목표");
  await page.click(close, "중단한 목표 닫기");
  await page.waitFor(`!${goalBar}`, "닫힘");
  await gone(page, goalBar, "같은 채팅의 전 목표가 대신 뜨지 않음");

  // 분업 띠.
  const closeSquad = labelled(squadBar, "분업 닫기");
  const stop = async (text: string) => {
    await split(page, text);
    expect(await page.eval<boolean>(`!${closeSquad}`), `승인 대기 분업은 닫을 수 없음 (${text})`);
    await page.click(labelled(squadBar, "분업 중단"), "분업 중단");
    await page.waitFor(closeSquad, `${text} 중단`);
  };
  await stop("첫 분업");
  await stop("둘째 분업");
  await page.click(closeSquad, "둘째 분업 닫기");
  await page.waitFor(`!${squadBar}`, "분업 띠 닫힘");
  await gone(page, squadBar, "최신 분업을 닫아도 전의 분업이 대신 뜨지 않음");
  await goTo(page, other);
  await gone(page, squadBar, "한 곳에서 닫으면 다른 채팅에서도 안 뜸");
  await goTo(page, 0);
  await gone(page, squadBar, "다른 채팅에 갔다 와도 안 뜸");
  await page.reload();
  await ready(page);
  await gone(page, squadBar, "닫은 분업은 새로 읽어도 안 뜸");

  await goTo(page, 0);
  await split(page, "셋째 분업");
  expect(true, "새 분업은 뜸");
  await page.click(button(squadBar, "2개 시작"), "2개 시작");
  await page.waitFor(`${squadBar}?.querySelector('.squad-verdict')`, "종합 판단", 30_000);
  await page.click(closeSquad, "셋째 분업 닫기");
  await page.waitFor(`!${squadBar}`, "닫힘");
  await page.reload();
  await ready(page);
  await gone(page, squadBar, "끝난 분업도 닫으면 새로 읽어도 안 뜸");

  await goTo(page, other);
  await fromHistory(page, "셋째 분업");
  await page.waitFor(`${squadBar}?.textContent.includes('셋째 분업')`, "분업 다시 열기");
  await cancelBox(page);
  await page.click(labelled(squadBar, "one 비교"), "one 비교");
  // 창이 열리며 움직이는 동안에는 누른 자리가 단추를 벗어난다.
  await page.waitFor(`document.querySelector('.squad-compare') && document.querySelector('[role="dialog"]')?.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`, "비교 창", 20_000);
  expect(true, "기록에서 다시 연 분업은 비교·합치기를 할 수 있음");
  await page.click(button(`document.querySelector('.squad-compare')`, "닫기"), "비교 창 닫기");
  await page.waitFor(`!document.querySelector('.squad-compare') && !document.querySelector('[data-slot="dialog-overlay"]')`, "창 닫힘");
  await page.click(closeSquad, "다시 닫기");
  await fromHistory(page, "둘째 분업");
  await page.waitFor(`${squadBar}?.textContent.includes('둘째 분업')`, "전의 분업 다시 열기");
  expect(true, "더 새 분업이 있어도 닫은 전의 분업을 다시 열 수 있음");
  await cancelBox(page);
  await page.click(closeSquad, "다시 닫기");
  await gone(page, squadBar, "다시 연 것을 닫으면 아무것도 안 뜸");

  // 저장한 id 정리: 이 폴더의 목록에 없는 것만 지우고, 다시 도는 것은 닫음을 푼다.
  await goTo(page, 0);
  await goal(page, "[[ask]] 다시 도는 목표");
  await page.waitFor(`${goalBar}.textContent.includes('답 대기')`, "답 대기", 20_000);
  const stored = `JSON.parse(localStorage.getItem("gaon.dismissed")).state`;
  const waiting = await page.eval<string>(`globalThis.__waiting.at(-1)`);
  await page.eval(`(() => {
    const v = JSON.parse(localStorage.getItem("gaon.dismissed"));
    const ws = JSON.parse(localStorage.getItem("gaon.layout")).active;
    v.state.goals[${JSON.stringify(waiting)}] = ws;
    v.state.goals.gone = ws; v.state.squads.gone = ws; v.state.goals.elsewhere = "/no/such/folder";
    localStorage.setItem("gaon.dismissed", JSON.stringify(v));
  })()`);
  await page.reload();
  await ready(page);
  await goTo(page, 0);
  await page.waitFor(`!${stored}.goals.gone && !${stored}.squads.gone`, "목록에 없는 id 정리");
  expect(true, "서버 목록에 없는 id는 지움");
  await page.waitFor(`${goalBar}?.textContent.includes('다시 도는 목표') && !(${JSON.stringify(waiting)} in ${stored}.goals)`, "다시 도는 목표");
  expect(true, "닫아 둔 것이 다시 도는 중이면 다시 보이고 닫음을 지움");
  expect(await page.eval<boolean>(`!!${stored}.goals.elsewhere`), "목록을 받지 않은 폴더의 id는 남김");
  expect(await page.eval<boolean>(`Object.keys(${stored}.goals).length === 3 && Object.keys(${stored}.squads).length === 2`), "목록에 있는 닫음은 그대로");
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}
