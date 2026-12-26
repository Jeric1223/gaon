// 되돌리기 버튼·확인 창과 되돌린 뒤의 화면. 세션은 가짜다(실제 체크포인트는 server/harness/rewind.test.ts).
// "[[rewind-files]]"만 임시 작업 폴더의 파일을 실제로 고치고 되돌린다.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect, idle, pane, say } from "./common";

const BUTTON = `document.querySelectorAll('.msg.user .msg-rewind')`;
const dialog = `document.querySelector('[role="dialog"]')`;
const dialogText = `(${dialog}?.textContent ?? "")`;
const dialogButton = (label: string) => `[...(${dialog}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === ${JSON.stringify(label)})`;

/** 셸 명령 경고가 화면에 실제로 보이는가. */
const warningShown = `[...(${dialog}?.querySelectorAll('p') ?? [])].some((p) => p.textContent === '셸 명령으로 바뀐 파일은 돌아오지 않을 수 있습니다.' && p.checkVisibility({ opacityProperty: true }) && p.getBoundingClientRect().height > 0)`;
const last = (selector: string) => `[...document.querySelectorAll('${selector}')].at(-1)`;
const tab = (name: string) => `[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent === ${JSON.stringify(name)})`;
const editor = `document.querySelector('.file-tab .cm-content')`;
const editorText = `(${editor}?.textContent ?? "")`;
const alertText = `[...document.querySelectorAll('.file-tab [role="alert"]')].map((a) => a.textContent).join(" ")`;
const saveDisabled = `[...document.querySelectorAll('.file-tab-head button')].find((b) => b.textContent === '저장')?.disabled === true`;

/** 창의 버튼 누르기. 창이 커지며 나타나는 동안 누르면 좌표가 빗나가 가끔 눌리지 않아, 애니메이션이 끝난 뒤에 누른다. */
async function press(page: Page, label: string): Promise<void> {
  await page.waitFor(`${dialog}?.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`, "창이 다 열림");
  await page.click(dialogButton(label), label);
}

export async function rewindCheck(run: Run): Promise<void> {
  // Codex 채팅에서 이유가 보이는지도 봐야 해서 가짜 Codex를 켠다.
  const page = await openApp(run, { serverEnv: { GAON_SMOKE_CODEX: "1" } });
  await page.waitFor(composer(0), "입력창", 20_000);
  await say(page, 0, "기준 없는 글");
  await page.waitFor(idle(0), "답");
  await say(page, 0, "[[rewind]] 파일 고쳐 줘");
  await page.waitFor(idle(0), "답");
  await page.waitFor(`${BUTTON}.length === 2 && ${BUTTON}[1].getAttribute('aria-disabled') === 'false'`, "버튼");
  expect((await page.eval<number>(`${BUTTON}.length`)) === 2, "내 메시지마다 버튼이 있음");

  expect(await page.eval<boolean>(`${BUTTON}[0].getAttribute('aria-disabled') === 'true' && ${BUTTON}[0].title.includes('되돌릴 기준이 없습니다')`), "기준 없는 글의 버튼은 꺼져 있고 이유가 있음");
  await page.click(`${BUTTON}[0]`, "꺼진 버튼");
  await page.waitFor(`${dialogText}.includes('되돌릴 기준이 없습니다')`, "꺼진 이유");
  expect(!(await page.eval<boolean>(`!!${dialogButton("되돌리기")}`)), "꺼진 버튼의 창에는 실행 버튼이 없음");
  await press(page, "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");

  await page.click(`${BUTTON}[1]`, "되돌리기 버튼");
  await page.waitFor(`${dialogText}.includes('파일 2개가 바뀝니다 · +3줄 −1줄')`, "미리보기");
  await page.waitFor(warningShown, "확인 창의 셸 명령 경고");
  expect(await page.eval<boolean>(warningShown), "확인 창에 셸 명령 경고가 보임");
  expect(await page.eval<boolean>(`${dialogText}.includes('src/app.ts') && ${dialogText}.includes('notes.md') && !${dialogText}.includes('파일을 되돌렸습니다')`), "확인 전: 파일 목록과 줄 수를 보여 주고 실행하지 않음");
  await press(page, "취소");
  await page.waitFor(`!${dialog}`, "창 닫힘");
  await page.click(`${BUTTON}[1]`, "되돌리기 버튼");
  await page.waitFor(dialogButton("되돌리기"), "실행 버튼");
  await press(page, "되돌리기");
  await page.waitFor(`${dialogText}.includes('파일을 되돌렸습니다')`, "완료");
  expect(true, "확인하면 실행하고 결과를 알림");
  await press(page, "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");

  await say(page, 0, "[[stream]] 조각");
  await page.waitFor(`${BUTTON}[1]?.title.includes('응답이 끝난 뒤')`, "응답 중 이유");
  expect(await page.eval<boolean>(`[...${BUTTON}].every((b) => b.getAttribute('aria-disabled') === 'true')`), "응답 중에는 모든 버튼이 꺼지고 이유가 있음");
  await page.waitFor(`${idle(0)} && ${BUTTON}[1].getAttribute('aria-disabled') === 'false'`, "끝나면 다시 켜짐", 20_000);

  await page.reload();
  await page.waitFor(`${composer(0)} && ${BUTTON}[1]?.getAttribute('aria-disabled') === 'false'`, "새로고침 뒤", 20_000);
  expect(true, "새로고침 뒤 지난 글의 버튼도 켜짐");

  await say(page, 0, "[[rewind-empty]] 바뀔 것 없음");
  await page.waitFor(`${idle(0)} && ${last(".msg.user .msg-rewind")}.getAttribute('aria-disabled') === 'false'`, "답");
  await page.click(last(".msg.user .msg-rewind"), "되돌리기 버튼");
  await page.waitFor(`${dialogText}.includes('바뀔 파일이 없습니다')`, "빈 미리보기");
  await page.waitFor(warningShown, "바뀔 파일이 0개일 때의 경고");
  expect(await page.eval<boolean>(warningShown), "바뀔 파일이 0개여도 셸 명령 경고가 보임");
  await press(page, "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");

  await skipAndFailCheck(page);
  await refreshCheck(run, page);
  await unavailableCheck(page);
}

/** 버튼·창에 이유가 화면에 실제로 보이는가. */
const visible = (selector: string, text: string) =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].some((e) => e.textContent.includes(${JSON.stringify(text)}) && e.checkVisibility({ opacityProperty: true }) && e.getBoundingClientRect().height > 0)`;
const rewindSent = `globalThis.__sent.filter((m) => m.type === 'chat.rewind').length`;

/** 되돌릴 수 없는 경우와 건너뛴 파일이 창에 보이는가. */
async function skipAndFailCheck(page: Page): Promise<void> {
  const open = async (text: string) => {
    await say(page, 0, text);
    await page.waitFor(`${idle(0)} && ${last(".msg.user .msg-rewind")}.getAttribute('aria-disabled') === 'false'`, "답");
    await page.click(last(".msg.user .msg-rewind"), "되돌리기 버튼");
  };
  await open("[[rewind-fail]] 체크포인트 없음");
  await page.waitFor(visible('[role="dialog"] [role="alert"]', "체크포인트가 없어 되돌릴 수 없습니다"), "되돌릴 수 없는 이유");
  expect(!(await page.eval<boolean>(`!!${dialogButton("되돌리기")}`)), "canRewind false: 이유가 보이고 실행 버튼이 없음");
  await press(page, "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");

  await open("[[rewind-skip]] 일부 건너뜀");
  await page.waitFor(dialogButton("되돌리기"), "실행 버튼");
  await press(page, "되돌리기");
  await page.waitFor(visible('[role="dialog"] [role="status"] p', "파일 1개는 되돌리지 못하고 건너뛰었습니다"), "건너뛴 수");
  await page.waitFor(visible('[aria-label="건너뛴 파일"] li', "src/app.ts"), "건너뛴 파일 이름");
  expect(await page.eval<boolean>(`!${dialogText}.includes('notes.md')`), "건너뛴 파일의 수와 이름을 알림(되돌린 파일은 빼고)");
  await press(page, "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");
}

/** 터미널로 보는 중과 Codex 채팅: 이유가 보이고 되돌리기 요청이 나가지 않는다. */
async function unavailableCheck(page: Page): Promise<void> {
  const view = (name: string) => `[...document.querySelectorAll('[aria-label="이 세션 보기 방식"] [role="radio"]')].find((b) => b.textContent === '${name}')`;
  await page.click(tab(await page.eval<string>(`globalThis.__chatTab`)), "채팅 탭");
  await page.waitFor(`document.querySelector('.msg.user .msg-rewind')`, "채팅 보기");
  await page.eval(`void (globalThis.__sent.length = 0)`);
  // 앞 점검이 열어 둔 Git 패널이 보기 전환 버튼을 덮는다.
  await page.click(`document.querySelector('[aria-label="Git 변경"]')`, "Git 패널 닫기");
  await page.waitFor(`!document.querySelector('.git-panel')`, "Git 패널 닫힘");
  await page.click(view("터미널"), "터미널로 보기");
  await page.waitFor(visible(".term-rewind-note", "터미널로 보는 중에는 파일을 되돌릴 수 없습니다"), "터미널 보기의 이유");
  expect(await page.eval<boolean>(`!document.querySelector('.msg-rewind') && !${dialog}`), "터미널로 보는 중: 이유가 보이고 되돌리기 버튼·창이 없음");
  await Bun.sleep(300);
  expect((await page.eval<number>(rewindSent)) === 0, "터미널로 보는 중에는 되돌리기 요청이 나가지 않음");
  await page.click(view("채팅"), "채팅으로 보기");
  await page.waitFor(`document.querySelector('.msg.user .msg-rewind[aria-disabled="false"]') && !document.querySelector('.term-rewind-note')`, "채팅으로 돌아오면 다시 쓸 수 있음", 20_000);
  expect(true, "채팅으로 돌아오면 버튼이 다시 켜지고 안내가 사라짐");

  // 응답 중: 눌러도 이유만 보인다.
  await say(page, 0, "[[stream]] 조각");
  await page.waitFor(`${last(".msg.user .msg-rewind")}?.title.includes('응답이 끝난 뒤')`, "응답 중 이유");
  await page.eval(`void (globalThis.__sent.length = 0)`);
  await page.click(last(".msg.user .msg-rewind"), "응답 중의 버튼");
  await page.waitFor(visible('[role="dialog"] [role="alert"]', "응답이 끝난 뒤에 되돌릴 수 있습니다"), "응답 중 이유");
  expect((await page.eval<number>(rewindSent)) === 0, "응답 중: 누르면 이유가 보이고 요청이 나가지 않음");
  await press(page, "닫기");
  await page.waitFor(idle(0), "응답 끝", 20_000);

  // 처음부터 연 Claude 터미널 탭에도 같은 이유가 보인다.
  await page.eval(`void (globalThis.__sent.length = 0)`);
  await page.click(`document.querySelector('[aria-label="탭 추가"]')`, "탭 추가");
  await page.click(`[...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent.includes('새 Claude 터미널'))`, "새 Claude 터미널");
  await page.waitFor(visible(".term-rewind-note", "터미널로 보는 중에는 파일을 되돌릴 수 없습니다"), "터미널 탭의 이유");
  expect((await page.eval<number>(rewindSent)) === 0, "Claude 터미널 탭에도 이유가 보임");

  await page.click(`document.querySelector('[aria-label="탭 추가"]')`, "탭 추가");
  const item = (name: string) => `[...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent.includes('${name}'))`;
  await page.waitFor(item("다른 에이전트로 새 채팅"), "에이전트 메뉴");
  // 하위 메뉴는 마우스 좌표로 누르면 건너가는 사이에 닫힐 수 있어 요소를 직접 누른다.
  await page.eval(`void ${item("다른 에이전트로 새 채팅")}.click()`);
  await page.waitFor(item("Codex"), "Codex 항목");
  await page.eval(`void ${item("Codex")}.click()`);
  await page.waitFor(`${composer(0)} && !${pane(0)}.querySelector('.msg.user')`, "Codex 입력창");
  await say(page, 0, "[[rewind]] 코덱스에게");
  await page.waitFor(`${idle(0)} && ${last(".msg.user .msg-rewind")}`, "Codex 답");
  await page.eval(`void (globalThis.__sent.length = 0)`);
  await page.click(last(".msg.user .msg-rewind"), "Codex의 버튼");
  await page.waitFor(visible('[role="dialog"] [role="alert"]', "Claude 채팅에서만"), "Codex 이유");
  expect(!(await page.eval<boolean>(`!!${dialogButton("되돌리기")}`)) && (await page.eval<number>(rewindSent)) === 0, "Codex 채팅: 누르면 이유가 보이고 요청이 나가지 않음");
}

/** 되돌린 뒤의 git 상태와 파일 탭(깨끗한 것·편집 중인 것·지워진 것). */
async function refreshCheck(run: Run, page: Page): Promise<void> {
  // 화면이 서버에 보내는 요청을 적어 둔다(Git 패널을 닫은 채로도 상태를 다시 읽는지).
  await page.eval(`void (() => { const send = WebSocket.prototype.send; globalThis.__sent = []; WebSocket.prototype.send = function (d) { globalThis.__sent.push(JSON.parse(d)); return send.call(this, d); }; })()`);
  await say(page, 0, "[[rewind-files]] 파일 바꿔 줘");
  await page.waitFor(idle(0), "답");
  const chatTab = await page.eval<string>(`document.querySelector('[role="tab"][aria-selected="true"]').textContent`);
  await page.eval(`void (globalThis.__chatTab = ${JSON.stringify(chatTab)})`);

  const gitButton = `document.querySelector('[aria-label="Git 변경"]')`;
  const gitFiles = `(document.querySelector('.git-panel')?.textContent ?? "")`;
  await page.click(gitButton, "Git 패널");
  await page.waitFor(`${gitFiles}.includes('gone-edited.txt') && ${gitFiles}.includes('clean.txt')`, "바뀐 파일 목록");
  await page.click(gitButton, "Git 패널 닫기");

  await page.click(`document.querySelector('[aria-label="파일"]')`, "파일 패널");
  for (const name of ["clean.txt", "dirty.txt", "gone.txt", "gone-edited.txt"]) {
    await page.click(`document.querySelector('button.git-file[title="${name}"]')`, name);
    await page.waitFor(`${editorText}.includes('턴이 만든 내용')`, `${name} 탭`);
  }
  for (const name of ["dirty.txt", "gone-edited.txt"]) {
    await page.click(tab(name), `${name} 탭`);
    await page.waitFor(`document.querySelector('.file-tab-path')?.textContent === '${name}' && ${editorText}.includes('턴이 만든 내용')`, name);
    await page.click(editor, "편집기");
    await page.type("내편집");
    await page.waitFor(`${editorText}.includes('내편집') && !(${saveDisabled})`, "저장 안 된 편집");
  }

  await page.click(tab(chatTab), "채팅 탭");
  await page.click(last(".msg.user .msg-rewind"), "되돌리기 버튼");
  await page.waitFor(dialogButton("되돌리기"), "실행 버튼");
  await page.eval(`void (globalThis.__sent.length = 0)`);
  await press(page, "되돌리기");
  await page.waitFor(`${dialogText}.includes('파일을 되돌렸습니다')`, "완료");
  await page.waitFor(`globalThis.__sent.some((m) => m.type === 'git.status')`, "git 상태 요청");
  expect((await page.eval<number>(`globalThis.__sent.filter((m) => m.type === 'file.view').length`)) === 4, "되돌리면 git 상태와 열린 파일 탭 4개를 다시 읽음");
  await press(page, "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");

  const show = async (name: string) => {
    await page.click(tab(name), `${name} 탭`);
    await page.waitFor(`document.querySelector('.file-tab-path')?.textContent === '${name}'`, name);
  };
  await show("clean.txt");
  await page.waitFor(`${editorText}.includes('원래 내용')`, "새 내용");
  expect(!(await page.eval<boolean>(`${editorText}.includes('턴이')`)), "깨끗한 탭은 되돌린 내용으로 바뀜");

  await show("dirty.txt");
  await page.waitFor(`${alertText}.includes('디스크의 파일이 바뀌었습니다')`, "충돌 알림");
  expect(await page.eval<boolean>(`${editorText}.includes('내편집') && ${editorText}.includes('턴이 만든 내용') && ${saveDisabled}`), "편집 중인 탭은 그대로이고, 바뀐 것을 알리며 저장이 꺼짐");
  await page.click(editor, "편집기");
  await pressSave(page);

  await show("gone.txt");
  await page.waitFor(`document.querySelector('.file-tab-body')?.textContent.includes('파일이 없습니다')`, "지워진 파일 안내");
  expect(true, "지워진 파일의 깨끗한 탭은 없다고 알림");

  await show("gone-edited.txt");
  await page.waitFor(`${alertText}.includes('파일이 없습니다') && ${alertText}.includes('편집은 남아 있습니다')`, "지워진 파일의 초안 알림");
  expect(await page.eval<boolean>(`${editorText}.includes('내편집') && ${saveDisabled}`), "지워진 파일의 편집 중인 탭은 내용이 남고 저장이 꺼짐");
  await page.click(editor, "편집기");
  await pressSave(page);

  await page.click(gitButton, "Git 패널");
  await page.waitFor(`document.querySelector('.git-panel') && !${gitFiles}.includes('clean.txt')`, "git 상태 갱신");
  expect(!(await page.eval<boolean>(`${gitFiles}.includes('gone')`)), "Git 패널에 되돌린 뒤의 상태가 보임");

  // ⌘S를 눌렀어도 저장 요청이 없고 디스크는 되돌린 그대로다.
  await Bun.sleep(300);
  expect((await page.eval<number>(`globalThis.__sent.filter((m) => m.type === 'file.save').length`)) === 0, "⌘S로도 저장 요청이 나가지 않음");
  const found = (await readdir(path.join(run.dir, "home"), { recursive: true })).filter((f) => /(^|\/)(dirty|gone-edited)\.txt$/.test(f));
  expect(found.length === 1 && (await readFile(path.join(run.dir, "home", found[0]!), "utf8")) === "원래 내용\n", "디스크에는 되돌린 내용만 있음");
}

/** 편집기의 ⌘S. */
const pressSave = (page: Page) => page.eval(`void ${editor}.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: true, bubbles: true, cancelable: true }))`);
