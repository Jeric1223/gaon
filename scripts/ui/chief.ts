// 설정 → 비서: 연 폴더가 프로젝트로 보이고, 저장한 목표 상한이 기존 목표 모드의 시작을 막으며 이유와 바꾸는 곳을 보여 준다.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { serveApp } from "../smoke/app";
import { openChrome, type Page } from "../smoke/chrome";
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

const chiefLink = `document.querySelector('.chief-link')`;
const chiefInput = `document.querySelector('[aria-label="비서에게 보낼 글"]')`;
const lines = `[...document.querySelectorAll('.chief-log > p, .chief-log > .chief-answer')].map((e) => e.textContent).join(' | ')`;
const answers = `document.querySelectorAll('.chief-answer').length`;

async function ask(page: Page, text: string): Promise<void> {
  const before = await page.eval<number>(answers);
  await page.click(chiefInput, "비서 입력창");
  await page.type(text);
  // 지난 대화를 받기 전에는 Enter가 아무것도 보내지 않는다.
  await page.waitFor(`document.querySelector('.chief-input button:not([disabled])')`, "보낼 수 있음");
  await page.enter();
  await page.waitFor(`${answers} > ${before}`, "비서의 답").catch(async (e) => {
    console.log("화면:", await page.eval<string>(`document.querySelector('.chief')?.textContent`));
    throw e;
  });
}

/** 사이드바의 "비서": 덮어 열리고, 채팅을 고르면 닫히며, 새로고침과 두 창에서 같은 대화다. */
async function conversation(run: Run, url: string, page: Page): Promise<void> {
  expect(await page.eval<boolean>(`(() => { const side = document.querySelector('aside.side'); return side.querySelector('h1').nextElementSibling === ${chiefLink}; })()`), "비서가 사이드바 맨 위에 있음");
  await page.click(chiefLink, "비서");
  await page.waitFor(chiefInput, "비서 화면");
  await ask(page, "지금 뭐 돌고 있어?");
  const first = await page.eval<string>(lines);
  expect(first.includes("지금 뭐 돌고 있어?") && first.includes("프로젝트 목록을 읽음") && first.includes("gaon: 열린 채팅 1개"), "묻고, 읽은 것과 답이 보임");
  expect((await page.eval<string>(`${chiefInput}.value`)) === "", "받은 글은 입력창에서 비워짐");
  expect(await page.eval<boolean>(`!!document.querySelector('.pane-body') && !!document.querySelector('.pane-body').closest('[inert]')`), "아래 화면은 남아 있고 키보드가 닿지 않음");

  // ⌘D(칸 나누기)·⌘W(탭 닫기)는 가려진 칸에 닿지 않는다.
  const tabs = `document.querySelectorAll('.pane-body').length + ',' + document.querySelectorAll('aside.side [data-slot="chat-row"]').length`;
  const shape = await page.eval<string>(tabs);
  for (const key of ["d", "w"]) await page.eval(`void window.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', code: 'Key${key.toUpperCase()}', metaKey: true, bubbles: true, cancelable: true }))`);
  await new Promise((r) => setTimeout(r, 300));
  expect((await page.eval<string>(tabs)) === shape, "비서를 보는 동안 칸 나누기·탭 닫기 단축키는 아무것도 바꾸지 않음");

  await page.click(`document.querySelector('aside.side [data-slot="chat-row"]')`, "프로젝트의 채팅");
  await page.waitFor(`!document.querySelector('.chief') && !document.querySelector('.pane-body').closest('[inert]')`, "비서 닫힘");
  expect(true, "프로젝트의 채팅을 고르면 비서 화면이 닫힘");
  await page.click(chiefLink, "비서");
  await page.waitFor(chiefInput, "비서 화면");
  expect((await page.eval<string>(lines)) === first, "다른 곳을 보다 와도 같은 대화");

  const second = await openChrome(run);
  await second.goto(url);
  await second.waitFor(chiefLink, "두 번째 창", 20_000);
  await second.click(chiefLink, "비서");
  await second.waitFor(`${answers} === 1`, "두 번째 창의 대화");
  expect((await second.eval<string>(lines)) === first, "두 번째 창에도 같은 대화");
  await ask(second, "하나 더");
  await page.waitFor(`${answers} === 2`, "첫 창에 전달");
  expect((await page.eval<string>(lines)) === (await second.eval<string>(lines)), "한 창에서 물으면 다른 창에도 같은 답");

  await page.reload();
  await page.waitFor(chiefLink, "새로고침", 20_000);
  await page.click(chiefLink, "비서");
  await page.waitFor(`${answers} === 2`, "새로고침 뒤의 대화");
  expect((await page.eval<string>(lines)).startsWith(first), "새로고침해도 같은 대화");
  expect(second.errors.length === 0, `두 번째 창 예외 없음 ${second.errors.join()}`);
}

const card = (n: number) => `document.querySelectorAll('.chief-draft')[${n}]`;
const inCard = (n: number, label: string) => `${card(n)}.querySelector('[aria-label="${label}"]')`;
const cardButton = (n: number, label: string) => `[...${card(n)}.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(label)})`;
const draft = (v: Record<string, unknown>) => `[[draft]]${JSON.stringify(v)}`;

/** 초안 카드: 되묻기 → 상한에 막힘 → 확인 → 새 채팅에서 실행 → 비용을 몰라 멈춘 이유가 보임. */
async function drafts(run: Run, url: string, page: Page): Promise<void> {
  await page.reload();
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.click(chiefLink, "비서");
  await page.waitFor(chiefInput, "비서 화면");
  // 지난 대화가 온 뒤에 묻는다(그 전이면 지난 답을 새 답으로 센다).
  await page.waitFor(`${answers} === 2`, "지난 대화");

  await ask(page, draft({ project: "gaon", other: "blog", text: "글 정리" }));
  await page.waitFor(`!!${card(0)}`, "초안 카드");
  expect((await page.eval<string>(`${inCard(0, "프로젝트")}.value`)) === "" && (await page.eval<boolean>(`${cardButton(0, "시작")}.disabled`)), "어느 프로젝트인지 분명하지 않으면 비워 두고 시작할 수 없음");
  expect((await page.eval<string>(lines)).includes("어느 프로젝트에서 할까요?"), "어느 프로젝트인지 물음");
  await page.click(cardButton(0, "버리기"), "버리기");
  await page.waitFor(`!${card(0)}.querySelector('button')`, "버림");

  await ask(page, `gaon 작업 ${draft({ project: "gaon", text: "점검 초안 [[more]]", verify: "true", max_usd: 5 })}`);
  await page.waitFor(`!!${card(1)}`, "두 번째 카드");
  expect((await page.eval<string>(`${card(1)}.querySelector('select').selectedOptions[0].textContent`)).startsWith("gaon — /"), "프로젝트 이름과 경로가 보임");
  expect((await page.eval<string>(`${inCard(1, "완료 검사 명령")}.value`)) === "true", "완료 검사 명령이 보임");
  expect(!(await page.eval<boolean>(`!!document.querySelector('.goal-bar')`)), "초안만으로는 아무것도 시작하지 않음");

  const second = await openChrome(run);
  await second.goto(url);
  await second.waitFor(chiefLink, "두 번째 창", 20_000);
  await second.click(chiefLink, "비서");
  await second.waitFor(`!!${card(1)}`, "두 번째 창의 카드");

  await page.click(cardButton(1, "시작"), "시작");
  await page.waitFor(`!!${card(1)}.querySelector('.chief-confirm')`, "명령 확인");
  expect((await page.eval<string>(`${card(1)}.querySelector('.chief-confirm pre').textContent`)) === "true", "실행할 명령 전문을 보여 주고 되물음");
  await fill(page, inCard(1, "완료 검사 명령"), "test -d .");
  expect(!(await page.eval<boolean>(`!!${card(1)}.querySelector('.chief-confirm')`)), "고치면 앞의 확인은 사라짐");
  await page.click(cardButton(1, "시작"), "다시 시작");
  await page.waitFor(`${card(1)}.querySelector('.chief-confirm pre')?.textContent === 'test -d .'`, "다시 확인");
  await page.click(cardButton(1, "이대로 시작"), "이대로 시작");
  await page.waitFor(`${card(1)}.querySelector('.attach-error')?.textContent.includes('설정 → 비서')`, "상한에 막힘");
  expect(true, "하루 상한($1)을 넘는 비용 상한은 비서를 거쳐도 막히고 이유와 바꾸는 곳이 카드에 보임");

  await fill(page, inCard(1, "비용 상한"), "1");
  await page.click(cardButton(1, "시작"), "시작");
  await page.waitFor(`!!${card(1)}.querySelector('.chief-confirm')`, "명령 확인");
  await page.click(cardButton(1, "이대로 시작"), "이대로 시작");
  await page.waitFor(`${card(1)}.textContent.includes('일시정지') && ${card(1)}.querySelector('.warn')?.textContent.includes('설정 → 비서')`, "카드의 멈춘 이유", 20_000);
  expect((await page.eval<string>(`${card(1)}.querySelector('.warn').textContent`)).includes("금액을 알 수 없는 실행"), "금액을 몰라 멈춘 이유가 비서 카드에 보임");
  await second.waitFor(`[...${card(1)}.querySelectorAll('button')].map((b) => b.textContent).join() === '채팅 열기'`, "두 번째 창의 시작 단추가 사라짐");
  expect(true, "한 창에서 시작하면 다른 창에서는 다시 시작할 수 없음");

  await page.click(`document.querySelector('aside.side [data-slot="chat-row"]:last-of-type')`, "채팅");
  const rows = `[...document.querySelectorAll('aside.side [data-slot="chat-row"]')]`;
  await page.click(`${rows}.find((r) => r.textContent.includes('점검 초안')) ?? ${rows}.at(-1)`, "비서가 시작한 채팅");
  const bar = `[...document.querySelectorAll('.goal-bar')].find((b) => b.checkVisibility())`;
  await page.waitFor(`${bar}?.textContent.includes('점검 초안')`, "새 채팅의 목표 막대");
  const shown = await page.eval<string>(`${bar}.textContent`);
  expect(shown.includes("일시정지") && shown.includes("금액을 알 수 없는 실행") && shown.includes("설정 → 비서"), "일시정지한 채팅에서 이유와 바꾸는 곳이 보임");
  // 비서 대화의 카드에서 눌러 그 채팅으로 간다.
  await page.click(chiefLink, "비서");
  await page.waitFor(chiefInput, "비서 화면");
  await page.click(cardButton(1, "채팅 열기"), "채팅 열기");
  await page.waitFor(`!document.querySelector('.chief') && ${bar}?.textContent.includes('점검 초안')`, "카드에서 간 채팅");
  expect(true, "비서 대화에서 눌러 그 목표의 채팅으로 감");
  expect(second.errors.length === 0, `두 번째 창 예외 없음 ${second.errors.join()}`);
}

export async function chiefCheck(run: Run): Promise<void> {
  const url = await serveApp(run);
  const page = await openChrome(run);
  await page.goto(url);
  await page.waitFor(composer(0), "입력창", 20_000);
  const saved = async (name: string) => JSON.parse(await readFile(path.join(run.dir, "home", ".gaon", "chief", name), "utf8"));

  await conversation(run, url, page);
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.click(`document.querySelector('aside.side [data-slot="chat-row"]')`, "프로젝트의 채팅");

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

  await page.click(back, "돌아가기");
  await drafts(run, url, page);
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}
