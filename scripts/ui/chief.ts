// 설정 → 비서: 연 폴더가 프로젝트로 보이고, 저장한 목표 상한이 기존 목표 모드의 시작을 막으며 이유와 바꾸는 곳을 보여 준다.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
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
/** 누를 수 있는 "보내기". 답하는 중에는 같은 자리에 켜진 "중단"이 있어 글로 가린다. */
const enabledSend = `[...document.querySelectorAll('.chief-input button:not([disabled])')].find((b) => b.textContent === '보내기')`;
/** "답하는 중…"이 있다. 답이 먼저 실리고 이 줄은 그 뒤에 사라진다. */
const answering = `[...document.querySelectorAll('.chief-log > p')].some((p) => p.textContent === '답하는 중…')`;

async function ask(page: Page, text: string): Promise<void> {
  const before = await page.eval<number>(answers);
  await page.click(chiefInput, "비서 입력창");
  await page.type(text);
  // 지난 대화를 받기 전에는 Enter가 아무것도 보내지 않는다.
  await page.waitFor(enabledSend, "보낼 수 있음");
  await page.enter();
  await page.waitFor(`${answers} > ${before} && !(${answering})`, "비서의 답").catch(async (e) => {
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

const reports = `[...document.querySelectorAll('.chief-report')]`;
const lastReport = `${reports}.at(-1)`;
const reportButton = (label: string) => `[...${lastReport}.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(label)})`;
const visibleBar = `[...document.querySelectorAll('.goal-bar')].find((b) => b.checkVisibility())`;

/** 소식 → 답하기 → 전달 → 끝남. "채팅 열기"는 열지 않은 폴더도 열어 그 채팅으로 간다. */
async function followUp(run: Run, url: string, page: Page): Promise<void> {
  await openSettings(page);
  await fill(page, field("하루 비용 상한"), "100");
  await page.click(button("상한 저장"), "상한 저장");
  await page.waitFor(`${button("상한 저장")}.disabled`, "저장됨");
  await page.click(back, "돌아가기");
  await page.click(chiefLink, "비서");
  await page.waitFor(chiefInput, "비서 화면");
  await page.waitFor(`${reports}.some((r) => r.textContent.includes('일시정지했습니다'))`, "멈춘 소식");
  expect(true, "상한에 막혀 멈춘 목표의 소식이 비서 대화에 옴");

  /** 시작한 뒤 초안 카드 n. */
  const begin = async (project: string, text: string) => {
    const n = await page.eval<number>(`document.querySelectorAll('.chief-draft').length`);
    await ask(page, `${project} 작업 ${draft({ project, text })}`);
    await page.click(cardButton(n, "시작"), "시작");
    await page.waitFor(`!!${card(n)}.querySelector('button') && ${card(n)}.querySelector('button').textContent === '채팅 열기'`, "시작됨");
  };
  await begin("blog", "[[ask]] 글 정리");
  await page.waitFor(`${lastReport}?.textContent.includes('답을 기다립니다: 카드 결제도 넣을까요?')`, "질문 소식");
  expect((await page.eval<string>(`${lastReport}.textContent`)).includes("blog · "), "어느 프로젝트의 어느 목표인지와 질문이 옴");

  await page.click(reportButton("채팅 열기"), "채팅 열기");
  await page.waitFor(`!document.querySelector('.chief') && ${visibleBar}?.textContent.includes('[[ask]] 글 정리')`, "그 채팅");
  expect((await page.eval<string>(`document.querySelector('aside.side').textContent`)).includes("blog"), "열지 않았던 폴더를 열고 그 목표의 채팅으로 감");

  await page.click(chiefLink, "비서");
  await page.waitFor(chiefInput, "비서 화면");
  await page.click(reportButton("답하기"), "답하기");
  const prefix = await page.eval<string>(`${chiefInput}.value`);
  expect(/^#\d+ $/.test(prefix), `답하기를 누르면 번호가 입력창에 채워짐(${prefix})`);
  await page.type("네 넣어 주세요");
  await page.waitFor(enabledSend, "보낼 수 있음");
  await page.enter();
  await page.waitFor(`${lines}.includes('전달했습니다: 네 넣어 주세요')`, "전달");
  await page.waitFor(`${lastReport}?.textContent.includes('끝났습니다')`, "끝남 소식");
  expect(true, "번호를 붙인 답이 그 목표에 전달되고, 끝나면 소식이 옴");

  // 번호 없는 답은 카드의 "보내기"를 눌러야 간다.
  await begin("gaon", "[[ask]] 두 번째");
  await page.waitFor(`${lastReport}?.textContent.includes('답을 기다립니다')`, "질문 소식");
  const reply = `document.querySelector('[aria-label="답 전달"]')`;
  await page.click(chiefInput, "비서 입력창");
  await page.type("그렇게 해 [[reply]]");
  await page.waitFor(enabledSend, "보낼 수 있음");
  await page.enter();
  await page.waitFor(`!!${reply}`, "답 카드");
  expect((await page.eval<string>(`${reply}.textContent`)).includes("gaon · ") && !(await page.eval<boolean>(`${lastReport}.textContent.includes('끝났습니다')`)), "어느 목표에 무엇을 보낼지 보여 주고, 누르기 전에는 가지 않음");
  await page.click(`${reply}.querySelector('button')`, "보내기");
  await page.waitFor(`${reply}.textContent.includes('보냈습니다') && ${lastReport}.textContent.includes('끝났습니다')`, "보낸 뒤");
  expect(true, "보내기를 누르면 한 번 전달되고 단추가 사라짐");

  // 모델이 고른 일시정지는 카드만 올라오고, 사용자가 쓴 "#번호 중단"은 바로 한다.
  await begin("gaon", "[[ask]] 세 번째");
  await page.waitFor(`${lastReport}?.textContent.includes('세 번째') && ${lastReport}.textContent.includes('답을 기다립니다')`, "질문 소식");
  const control = `document.querySelector('[aria-label="목표 제어"]')`;
  await page.click(reportButton("답하기"), "답하기");
  const prefix3 = await page.eval<string>(`${chiefInput}.value`);
  const say = async (text: string) => {
    await fill(page, chiefInput, text);
    await page.waitFor(enabledSend, "보낼 수 있음");
    await page.enter();
  };
  await say("gaon 것 잠깐 멈춰 [[pause]]");
  await page.waitFor(`!!${control}`, "제어 카드");
  const before = await page.eval<string>(`${control}.textContent`);
  expect(before.includes("세 번째") && before.includes("일시정지할까요?") && !(await page.eval<boolean>(`${lines}.includes('일시정지했습니다. 지금')`)), "어느 목표를 일시정지할지 보여 주고, 누르기 전에는 하지 않음");
  await page.click(`${control}.querySelector('button')`, "일시정지");
  await page.waitFor(`${control}.textContent.includes('실행했습니다') && !${control}.querySelector('button')`, "실행됨");
  expect(true, "카드를 누르면 일시정지하고 단추가 사라짐");
  await say(`${prefix3}중단`);
  await page.waitFor(`${lines}.includes("세 번째': 중단했습니다.")`, "중단");
  expect(true, "\"#번호 중단\"은 바로 중단함");
  await folders(run, page, begin);
  await away(page, begin);
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}

/** 같은 폴더에서 도는 목표가 있으면 막고, 카드에서 worktree로 시작한다. */
async function folders(run: Run, page: Page, begin: (project: string, text: string) => Promise<void>): Promise<void> {
  const home = path.join(await realpath(run.dir), "home");
  const site = path.join(home, "site");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: site, env: { PATH: process.env.PATH, HOME: home }, encoding: "utf8" }).trim();
  await mkdir(site);
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "init");
  await ask(page, `site ${draft({ project: "site", other: "site", text: "버릴 것" })}`);
  const first = (await page.eval<number>(`document.querySelectorAll('.chief-draft').length`)) - 1;
  await page.click(cardButton(first, "버리기"), "버리기");
  await begin("site", "[[ask]] 먼저 도는 일");

  const n = await page.eval<number>(`document.querySelectorAll('.chief-draft').length`);
  await ask(page, `site 작업 ${draft({ project: "site", text: "[[ask]] 겹치는 일" })}`);
  expect(!(await page.eval<boolean>(`${card(n)}.querySelector('input[type="checkbox"]').checked`)), "worktree는 고르지 않은 채로 올라옴");
  await page.click(cardButton(n, "시작"), "시작");
  await page.waitFor(`${card(n)}.querySelector('.attach-error')?.textContent.includes("이미 도는 목표가 있어 시작하지 않았습니다: '[[ask]] 먼저 도는 일'")`, "막힌 이유");
  expect(git("worktree", "list").split("\n").length === 1, "같은 폴더에서 도는 목표가 있으면 시작하지 않고 이유가 보임");
  await page.click(cardButton(n, "worktree에서 시작"), "worktree에서 시작");
  await page.waitFor(`${card(n)}.querySelector('b').textContent.startsWith('site (worktree) · ') && !!${cardButton(n, "채팅 열기")}`, "시작됨");
  const trees = git("worktree", "list").split("\n");
  expect(trees.length === 2 && /\[gaon\/chief-[0-9a-f]{8}\]$/.test(trees[1]!), "카드의 단추로 새 worktree에서 시작함");
  await page.click(cardButton(n, "채팅 열기"), "채팅 열기");
  await page.waitFor(`!document.querySelector('.chief') && ${visibleBar}?.textContent.includes('겹치는 일')`, "worktree 채팅");
  expect(true, "worktree에서 도는 목표의 채팅으로 감");
  for (const [text, i] of [["먼저 도는 일", 0], ["겹치는 일", 1]] as const) {
    await page.click(chiefLink, "비서");
    await page.waitFor(chiefInput, "비서 화면");
    const id = await page.eval<string>(`${reports}.find((r) => r.textContent.includes('${text}')).textContent.match(/^#\\d+/)[0]`);
    await fill(page, chiefInput, `${id} 중단`);
    await page.waitFor(enabledSend, "보낼 수 있음");
    await page.enter();
    await page.waitFor(`${lines}.includes("${text}': 중단했습니다.")`, `중단 ${i}`);
  }
  await compare(page, site, git, n);
}

const dialog = `document.querySelector('.squad-compare')`;
const inDialog = (label: string) => `[...(${dialog}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === ${JSON.stringify(label)})`;

/** 끝난 worktree 목표(카드 n): 비교를 보고, 눌러야만 합치고, 충돌하면 합칠 수 없다. */
async function compare(page: Page, site: string, git: (...args: string[]) => string, n: number): Promise<void> {
  const worktree = /^worktree (.*chief-[0-9a-f]{8})$/m.exec(git("worktree", "list", "--porcelain"))![1]!;
  // 합치기 커밋은 앱이 만든다.
  git("config", "user.name", "t");
  git("config", "user.email", "t@t");
  // 가짜 작업 채팅은 파일을 고치지 않으므로 결과를 여기서 만든다.
  await writeFile(path.join(worktree, "a.txt"), "비서\n");
  const settled = `${dialog}.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`;
  const open = async () => {
    await page.waitFor(`!!${cardButton(n, "비교")}`, "비교 단추");
    await page.click(cardButton(n, "비교"), "비교");
    await page.waitFor(`${dialog}?.querySelector('.squad-files') && ${settled}`, "비교 창", 20_000);
  };
  const close = async () => {
    await page.click(inDialog("닫기"), "닫기");
    await page.waitFor(`!${dialog} && !document.querySelector('[data-slot="dialog-overlay"]')`, "창 닫힘");
  };
  expect(!(await page.eval<boolean>(`!!${cardButton(0, "비교")}`)), "worktree에서 하지 않은 목표에는 비교가 없음");
  const head = git("rev-parse", "HEAD");
  await open();
  const text = await page.eval<string>(`${dialog}.textContent`);
  expect(text.includes("겹치는 일") && text.includes("끝내지 못한 목표입니다(중단)") && text.includes("추가a.txt커밋 안 됨"), "어느 목표의 무엇이 바뀌었는지 보임");
  expect(git("rev-parse", "HEAD") === head && !existsSync(path.join(site, "a.txt")), "비교를 봐도 합쳐지지 않음");
  await page.click(inDialog("main에 합치기"), "main에 합치기");
  await page.waitFor(`${dialog}.textContent.includes('main에 합쳤습니다')`, "합친 알림", 20_000);
  expect(git("rev-parse", "HEAD") !== head && (await readFile(path.join(site, "a.txt"), "utf8")) === "비서\n" && (await page.eval<boolean>(`${inDialog("main에 합치기")}.disabled`)), "누르면 합치고, 합친 것은 다시 누를 수 없음");
  await close();
  expect(await page.eval<boolean>(`${card(n)}.textContent.includes('main에 합침') && ${lines}.includes("겹치는 일': main에 합쳤습니다")`), "카드와 대화에 합쳤다고 남음");

  await writeFile(path.join(worktree, "a.txt"), "비서가 또 고침\n");
  await writeFile(path.join(site, "a.txt"), "내가 고침\n");
  git("commit", "-qam", "mine");
  const mine = git("rev-parse", "HEAD");
  await open();
  await page.waitFor(`${dialog}.textContent.includes('합치면 충돌합니다: a.txt')`, "충돌 표시");
  expect((await page.eval<boolean>(`${inDialog("main에 합치기")}.disabled`)) && git("rev-parse", "HEAD") === mine && git("status", "--porcelain") === "", "충돌하면 알려 주고 합칠 수 없으며 프로젝트 폴더는 그대로");
  await close();
}

/** 비서를 보지 않는 동안 온 소식: 알림 한 번, 사이드바의 수, 알림을 누르면 설정을 닫고 비서가 열리며 수가 사라진다. */
async function away(page: Page, begin: (project: string, text: string) => Promise<void>): Promise<void> {
  const unread = `document.querySelector('.chief-link .chief-unread')?.textContent`;
  // OS 알림 대신 무엇을 띄우려 했는지 적는다.
  await page.eval(`void (window.notes = [], window.Notification = class { static permission = 'granted'; constructor(title, o) { this.title = title; this.body = o.body; window.notes.push(this); } close() {} })`);
  await begin("gaon", "[[ask]] 네 번째");
  await page.waitFor(`${lastReport}?.textContent.includes('네 번째') && ${lastReport}.textContent.includes('답을 기다립니다')`, "질문 소식");
  await page.waitFor(`!document.querySelector('.chief-unread')`, "보고 있는 소식은 읽음");
  expect((await page.eval<number>(`window.notes.length`)) === 0, "비서를 보고 있으면 알리지 않고 안 읽은 수도 남지 않음");
  await page.click(reportButton("채팅 열기"), "채팅 열기");
  const answer = `[...document.querySelectorAll('[aria-label="비서 질문에 답하기"]')].find((e) => e.checkVisibility())`;
  await page.click(answer, "목표 막대의 답 칸");
  await page.type("네");
  await page.enter();
  await page.waitFor(`${unread} === '1'`, "사이드바의 안 읽은 수");
  const notes = await page.eval<string>(`window.notes.map((n) => n.title + ' / ' + n.body).join(' | ')`);
  expect(/^비서: 목표 완료 \/ #\d+ gaon · '\[\[ask\]\] 네 번째' — 끝났습니다/.test(notes) && !notes.includes(" | "), `떠나 있으면 알림이 한 번 옴(${notes})`);
  await openSettings(page);
  await page.eval(`void window.notes[0].onclick()`);
  await page.waitFor(chiefInput, "비서 화면");
  await page.waitFor(`!document.querySelector('.chief-unread')`, "읽음");
  expect(true, "알림을 누르면 설정을 닫고 비서가 열리며 안 읽은 수가 사라짐");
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
  const startButton = `[...${start}.querySelectorAll('button')].find((b) => b.textContent === '시작')`;
  await page.waitFor(`${start}.textContent.includes('남은 금액($1.00)') && ${startButton}.disabled && ${start}.textContent.includes('하루 상한 설정 열기')`, "거부 이유");
  expect(!(await page.eval<boolean>(`!!document.querySelector('.goal-bar')`)), "상한에 막히면 목표를 만들지 않고 이유와 바꾸는 곳을 보여 줌");

  await openSettings(page);
  await page.click(field("gaon 빼기"), "빼기");
  await page.waitFor(`!${field("gaon 설명")}`, "목록에서 빠짐");
  expect((await saved("projects.json")).length === 0, "뺀 프로젝트는 파일에서도 빠짐");

  await page.click(back, "돌아가기");
  await drafts(run, url, page);
  await followUp(run, url, page);
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}
