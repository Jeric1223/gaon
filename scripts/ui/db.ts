// 데이터베이스 탭: 접속 추가·시험·수정·삭제, 실행과 결과, 전부 가져오기, 취소, 위험 쿼리 확인, 새로고침. 가짜 DB와 임시 HOME만 쓴다.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const PASSWORD = "CANARY-db-password";
// 화면이 서버와 주고받은 것.
const RECORD = `(() => {
  globalThis.__sent = []; globalThis.__got = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) {
    if (!this.__heard) { this.__heard = true; this.addEventListener("message", (e) => globalThis.__got.push(String(e.data))); }
    try { globalThis.__sent.push(JSON.parse(d)); } catch {}
    return send.call(this, d);
  };
})()`;

const labelled = (label: string) => `document.querySelector('[aria-label="${label}"]')`;
const dialog = `document.querySelector('[role="dialog"]:not([data-slot="popover-content"])')`;
const inDialog = (label: string) => `${dialog}?.querySelector('[aria-label="${label}"]')`;
const button = (root: string, text: string) => `[...(${root}?.querySelectorAll('button') ?? [])].find((b) => b.textContent.startsWith(${JSON.stringify(text)}) && !b.disabled)`;
const still = `${dialog}?.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`;
const noDialog = `!${dialog} && !document.querySelector('[data-slot="dialog-overlay"]')`;
const tab = `document.querySelector('.db-tab')`;
const status = `document.querySelector('.db-status')?.textContent`;
const output = `document.querySelector('.db-output')?.textContent`;
const cells = `[...document.querySelectorAll('.db-grid-row [role="cell"]')]`;
const dbTab = `[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.includes('시험 DB'))`;
const runs = `globalThis.__sent.filter((m) => m.type === "db.run")`;

const META = 4;
async function key(page: Page, name: string, code: string, vk: number, modifiers = 0): Promise<void> {
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: name, code, windowsVirtualKeyCode: vk, modifiers });
}

async function fill(page: Page, label: string, text: string): Promise<void> {
  await page.click(inDialog(label), label);
  await page.eval(`${inDialog(label)}.select()`);
  await page.type(text);
}

const completions = `document.querySelector('.cm-tooltip-autocomplete li[aria-selected]')`;
/** 편집기를 비우고 적은 뒤 ⌘↵. waitFirst가 있으면 그것을 보고 나서 실행한다. */
async function runSql(page: Page, sql: string, waitFirst?: string): Promise<void> {
  await page.waitFor(noDialog, "창이 없는 상태");
  await page.click(`${tab}.querySelector('.cm-content')`, "SQL 편집기");
  await key(page, "a", "KeyA", 65, META);
  await page.type(sql);
  await page.waitFor(`${tab}.querySelector('.cm-content').textContent === ${JSON.stringify(sql)}`, `"${sql}" 입력`);
  if (waitFirst) await page.waitFor(waitFirst, waitFirst);
  await key(page, "Enter", "Enter", 13, META);
}

const editorText = `[...${tab}.querySelectorAll('.cm-line')].map((l) => l.textContent).join("\\n")`;
const bar = `${tab}.querySelector('.db-ask')`;
const askInput = labelled("AI에게 요청");
const preview = `${labelled("AI의 답")}?.textContent`;
const focused = `document.activeElement`;

/** ⌘I: 미리보기, 넣기(Tab)·버리기(Esc), ⌘Z, 선택 고치기, AI로 고치기. 끝나면 편집기를 앞 점검의 글로 되돌린다. */
async function askCheck(page: Page): Promise<void> {
  const openBar = async () => {
    await page.click(`${tab}.querySelector('.cm-content')`, "SQL 편집기");
    await key(page, "i", "KeyI", 73, META);
    await page.waitFor(`${focused} === ${askInput}`, "⌘I 입력칸");
  };
  const request = async (text: string) => {
    await page.type(text);
    await key(page, "Enter", "Enter", 13);
  };
  await page.click(`${tab}.querySelector('.cm-content')`, "SQL 편집기");
  await key(page, "a", "KeyA", 65, META);
  await key(page, "Backspace", "Backspace", 8);
  await openBar();
  await request("이름 목록");
  await page.waitFor(`${preview} === "SELECT name FROM people" && ${bar}.textContent.includes('넣기')`, "AI의 답");
  expect(await page.eval<boolean>(`${editorText} === "" && !globalThis.__sent.some((m) => m.type === "db.run" && m.sql === "SELECT name FROM people")`), "⌘I의 답은 미리보기에만 보이고 편집기를 바꾸거나 실행하지 않음");
  await key(page, "Tab", "Tab", 9);
  await page.waitFor(`${editorText} === "SELECT name FROM people" && !${bar} && ${tab}.querySelector('.cm-content').contains(${focused})`, "Tab으로 넣기");
  await key(page, "z", "KeyZ", 90, META);
  await page.waitFor(`${editorText} === ""`, "⌘Z");
  expect(true, "Tab으로 넣고 ⌘Z 한 번으로 되돌림");

  await page.type("SELECT id FROM people");
  await key(page, "a", "KeyA", 65, META);
  await key(page, "i", "KeyI", 73, META);
  await page.waitFor(`${focused} === ${askInput} && ${bar}.textContent.includes('선택한 SQL도 보냅니다')`, "선택을 함께 보낸다는 안내");
  await request("설명해 줘");
  await page.waitFor(`${preview}?.includes('읽는 쿼리입니다')`, "설명");
  expect(await page.eval<boolean>(`!${bar}.textContent.includes('넣기') && globalThis.__sent.filter((m) => m.type === "db.ai.ask").at(-1).sql === "SELECT id FROM people"`), "선택한 SQL을 보내고, 설명 답에는 넣기가 없음");
  await page.eval(`${askInput}.select()`);
  await request("느리게");
  await page.waitFor(`${preview}?.startsWith('\`\`\`sql')`, "써지는 중");
  await key(page, "Escape", "Escape", 27);
  await page.waitFor(`!${bar} && ${tab}.querySelector('.cm-content').contains(${focused}) && globalThis.__sent.at(-1).type === "db.ai.stop" && ${editorText} === "SELECT id FROM people"`, "Esc로 멈추고 편집기로");
  expect(true, "Esc가 도는 요청을 멈추고 닫으며 편집기 글은 그대로");

  await runSql(page, "SELECT bad");
  await page.waitFor(button(tab, "AI로 고치기"), "AI로 고치기");
  await page.click(button(tab, "AI로 고치기"), "AI로 고치기");
  await page.waitFor(`${preview} === "SELECT id FROM people" && ${bar}.textContent.includes('실패한 문장·오류')`, "고친 답");
  await key(page, "Tab", "Tab", 9);
  await page.waitFor(`${editorText} === "SELECT id FROM people"`, "실패한 문장을 바꿈");
  expect(true, "AI로 고치기는 실패한 문장을 바꿈");

  await openBar();
  await request("실패");
  await page.waitFor(`${bar}.querySelector('[role="alert"]')?.textContent === '가짜 AI가 실패했습니다' && ${askInput}.value === '실패'`, "실패 이유");
  expect(true, "실패하면 이유를 보이고 요청 글을 남김");
  await key(page, "Escape", "Escape", 27);
  await runSql(page, "DELETE FROM people");
  await page.waitFor(`${dialog} && ${still}`, "확인 창");
  await page.click(button(dialog, "실행"), "실행");
  await page.waitFor(`${output}?.includes('영향받은 행 1개') && ${noDialog}`, "영향받은 행");
}

const chat = `[...document.querySelectorAll('.db-chip')]`;

/** 채팅의 AI 조회: 허용 켜기, 새 채팅의 도구 줄, "DB 탭에서 열기", 결과의 "채팅에 묻기", # 테이블 목록, 끄면 거절. */
async function dbChatCheck(page: Page): Promise<void> {
  const allow = labelled("이 프로젝트의 AI에게 조회 허용");
  await page.click(dbTab, "데이터베이스 탭");
  await page.click(allow, "AI 조회 허용");
  await page.waitFor(`${dialog}?.textContent.includes('AI 모델로 전송') && ${dialog}.textContent.includes('조회 전용 계정') && ${still}`, "허용 안내");
  expect(await page.eval<boolean>(`${allow}.dataset.state === "unchecked"`), "기본은 꺼짐이고, 켜기 전에 전송과 계정 안내를 보임");
  await page.click(button(dialog, "허용"), "허용");
  await page.waitFor(`${noDialog} && ${allow}.dataset.state === "checked"`, "켜짐");

  await page.click(`document.querySelector('[role="tab"]')`, "채팅 탭");
  await page.waitFor(`!${tab}?.checkVisibility()`, "채팅 탭");
  // 켠 뒤 새로 연 채팅부터 싣는다.
  await key(page, "t", "KeyT", 84, META);
  await page.waitFor(composer(0), "새 채팅 입력창");
  await page.click(composer(0), "입력창");
  await page.type("[[db]] 사람 목록");
  await key(page, "Enter", "Enter", 13);
  // "DB 탭에서 열기"는 도구 결과가 온 뒤에 생기므로 두 줄이 모두 끝나기를 기다린다.
  await page.waitFor(`${chat}.length === 2 && ${chat}[0].textContent.includes('시험 DB · 2행') && !!${chat}[1].querySelector('[aria-label="끝남"]')`, "DB 조회 줄", 20_000);
  expect(await page.eval<boolean>(`${chat}[0].textContent.includes('SQL 보기') && !!${button(`${chat}[0]`, "DB 탭에서 열기")} && !!${button(`${chat}[1]`, "DB 탭에서 열기")}`), "조회 줄에 접속 이름·행 수·시간·SQL 보기·DB 탭에서 열기를 보임");
  const ran = await page.eval<number>(`${runs}.length`);
  await page.click(button(`${chat}[1]`, "DB 탭에서 열기"), "제안을 DB 탭에서 열기");
  await page.waitFor(`${tab}?.checkVisibility() && ${tab}.querySelector('.cm-content').textContent === 'DELETE FROM people WHERE id = 1' && ${labelled("접속")}.textContent.includes('시험 DB')`, "새 DB 탭");
  expect((await page.eval<number>(`${runs}.length`)) === ran, "제안한 SQL을 새 DB 탭에 채우기만 하고 실행하지 않음");

  await runSql(page, "SELECT rows 80");
  await page.waitFor(`${status}?.includes('80행')`, "80행");
  await page.click(`[...${tab}.querySelectorAll('.db-status input[type="checkbox"]')][0]`, "행도 넣기");
  await page.click(button(tab, "채팅에 묻기"), "채팅에 묻기");
  await page.waitFor(`${composer(0)}?.value.includes('SELECT rows 80') && ${composer(0)}.value.includes('결과 (50행, 처음 50행)')`, "입력창에 SQL과 행");
  expect(await page.eval<boolean>(`!globalThis.__sent.some((m) => m.type === "chat.send" && m.text.includes("SELECT rows 80"))`), "채팅에 묻기는 입력창에 채우기만 하고 보내지 않음(행은 50행까지)");

  const tables = `document.querySelector('[role="listbox"][aria-label="테이블"]')`;
  await page.click(composer(0), "입력창");
  // ⌘A는 textarea에 먹지 않으므로 직접 선택해 덮어쓴다.
  await page.eval(`${composer(0)}.select()`);
  await page.type("# 제목");
  expect(await page.eval<boolean>(`!${tables}`), "'# 제목'에서는 테이블 목록이 뜨지 않음");
  await page.eval(`${composer(0)}.select()`);
  await page.type("#peo");
  await page.waitFor(`${tables}?.textContent.includes('#시험 DB.people')`, "# 테이블 목록");
  await key(page, "Enter", "Enter", 13);
  await page.waitFor(`${composer(0)}.value === "#시험 DB.people " && !${tables}`, "고른 테이블");
  expect(true, "#으로 허용한 접속의 테이블을 골라 넣음");
  await key(page, "Enter", "Enter", 13);
  await page.waitFor(`${composer(0)}.value === "" && [...document.querySelectorAll('.messages')].some((m) => m.textContent.includes('#시험 DB.people'))`, "보낸 메시지");
  expect(await page.eval<boolean>(`!document.body.textContent.includes('gaon:db')`), "내 메시지에는 구조 글이 보이지 않음");

  await page.click(dbTab, "데이터베이스 탭");
  await page.waitFor(`${tab}?.checkVisibility()`, "데이터베이스 탭");
  await page.click(allow, "AI 조회 끄기");
  await page.waitFor(`${allow}.dataset.state === "unchecked"`, "꺼짐");
  await page.click(`[...document.querySelectorAll('[role="tab"]')].filter((t) => !/시험 DB|데이터베이스/.test(t.textContent)).at(-1)`, "새 채팅 탭");
  await page.waitFor(composer(0), "입력창");
  await page.click(composer(0), "입력창");
  await key(page, "a", "KeyA", 65, META);
  await page.type("[[db]] 다시");
  await key(page, "Enter", "Enter", 13);
  await page.waitFor(`${chat}.length === 4 && !!${chat}[2].querySelector('[aria-label="실패"]')`, "끈 뒤의 조회", 20_000);
  expect(true, "끄면 열린 채팅에서도 바로 거절함");
}

export async function dbCheck(run: Run): Promise<void> {
  const page = await openApp(run, { initScript: RECORD });
  await page.waitFor(composer(0), "입력창", 20_000);
  await page.click(labelled("탭 추가"), "+ 단추");
  await page.click(`[...document.querySelectorAll('[data-slot="popover-content"] [role="option"]')].find((o) => o.textContent.includes('데이터베이스'))`, "+ 메뉴의 데이터베이스");
  await page.waitFor(`${tab}?.textContent.includes('접속을 고르거나 새로 만드세요')`, "빈 데이터베이스 탭");
  expect(true, "+ 메뉴에서 데이터베이스 탭을 엶");

  await page.click(labelled("새 접속"), "새 접속");
  await page.waitFor(`${inDialog("이름")} && ${still}`, "새 접속 창");
  await fill(page, "이름", "시험 DB");
  await fill(page, "사용자", "root");
  await fill(page, "데이터베이스 (선택)", "app");
  await fill(page, "비밀번호", PASSWORD);
  await page.click(button(dialog, "연결 테스트"), "연결 테스트");
  await page.waitFor(`${dialog}.textContent.includes('연결했습니다. 8.0-fake')`, "연결 테스트 결과");
  await page.click(button(dialog, "저장"), "저장");
  await page.waitFor(`${noDialog} && ${labelled("접속")}.textContent.includes('시험 DB')`, "저장한 접속이 골라짐");
  const settings = path.join(run.dir, "home", ".gaon");
  const files = await Promise.all((await readdir(settings, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => readFile(path.join(f.parentPath, f.name), "utf8")));
  expect(files.some((f) => f.includes("시험 DB")) && !files.some((f) => f.includes(PASSWORD)), "시험한 뒤 저장하고, 비밀번호는 설정 파일에 없음");
  await page.click(labelled("접속 수정"), "접속 수정");
  await page.waitFor(`${inDialog("비밀번호")} && ${still}`, "접속 수정 창");
  expect(await page.eval<boolean>(`${inDialog("비밀번호")}.value === "" && ${inDialog("비밀번호")}.placeholder.includes("저장됨") && !globalThis.__got.some((m) => m.includes(${JSON.stringify(PASSWORD)}))`), "수정 창은 비밀번호를 저장했는지만 알고, 서버도 화면에 보내지 않음");
  await page.click(button(dialog, "취소"), "취소");

  const row = (name: string) => `[...document.querySelectorAll('.db-tree-row')].find((r) => r.querySelector('.truncate').textContent === ${JSON.stringify(name)})`;
  await page.waitFor(noDialog, "창 닫힘");
  await page.click(row("app"), "스키마");
  await page.waitFor(row("people_v"), "뷰");
  await page.click(row("people"), "테이블");
  await page.waitFor(`${row("name")}?.textContent.includes('varchar(20)')`, "칸 목록");
  expect(true, "스키마·테이블·칸을 펼쳐 봄");

  await runSql(page, "SELECT rows 1200");
  await page.waitFor(`${status}?.includes('500행 · 더 있음') && ${cells}[1]?.textContent === '이름 1'`, "처음 500행");
  expect(await page.eval<boolean>(`${cells}.length < 200`), "⌘↵로 실행해 500행까지 받고, 보이는 행만 그림");
  await page.click(button(tab, "전부 가져오기"), "전부 가져오기");
  await page.waitFor(`${status}?.includes('1,200행') && !${status}.includes('더 있음')`, "1,200행");
  await page.eval(`document.querySelector('.db-grid').scrollTop = 1e9`);
  await page.waitFor(`${cells}.at(-1)?.textContent === '이름 1200'`, "마지막 행");
  expect((await page.eval<number>(`${runs}.length`)) === 1, "나머지를 다시 실행하지 않고 이어 받아 끝까지 스크롤됨");

  await runSql(page, "SELECT id, name FROM people");
  await page.waitFor(`${status}?.includes('2행')`, "2행");
  expect(await page.eval<boolean>(`${cells}[1].dataset.null === "true" && ${cells}[1].textContent === "NULL" && ${cells}[3].textContent === "" && !("null" in ${cells}[3].dataset)`), "NULL과 빈 문자열을 다르게 보임");
  await runSql(page, "SELECT bad");
  await page.waitFor(`${output}?.includes("You have an error in your SQL syntax near 'bad'")`, "DB 오류");
  await runSql(page, "SELECT slow");
  await page.click(button(tab, "취소"), "취소");
  await page.waitFor(`${output}?.startsWith('취소했습니다') && ${button(tab, "실행")}`, "취소됨");
  expect(true, "DB 오류를 그대로 보이고, 도는 쿼리를 취소함");

  await runSql(page, "SELECT id DESC", `${completions} && getComputedStyle(${completions}).color !== getComputedStyle(${completions}).backgroundColor`);
  await page.waitFor(`${status}?.includes('2행') && !${completions}`, "자동완성 목록이 닫힘");
  expect(true, "자동완성 목록이 떠 있어도 ⌘↵로 실행하고 목록을 닫음");

  await page.click(`${tab}.querySelector('.cm-content')`, "SQL 편집기");
  await key(page, "a", "KeyA", 65, META);
  for (const c of "SELECT * FROM ") await page.type(c);
  const offered = `[...document.querySelectorAll('.cm-tooltip-autocomplete li')].map((l) => l.textContent.replace(/[^\\w]/g, ""))`;
  await page.waitFor(`${offered}.includes("people") && ${offered}.includes("people_v") && !${offered}.includes("SELECT")`, "FROM 뒤의 테이블 목록");
  // 고르지 않은 줄도 읽혀야 한다: 글자와 바탕의 밝기 차이.
  const contrast = await page.eval<number>(`(() => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const light = (color) => { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const box = document.querySelector('.cm-tooltip-autocomplete');
    return Math.abs(light(getComputedStyle(box.querySelector('li:not([aria-selected])')).color) - light(getComputedStyle(box).backgroundColor));
  })()`);
  expect(contrast > 100, `FROM 뒤에 테이블 이름이 뜨고 글이 읽힘(밝기 차 ${Math.round(contrast)})`);
  await key(page, "Escape", "Escape", 27);

  const before = await page.eval<number>(`${runs}.length`);
  await runSql(page, "DELETE FROM people");
  await page.waitFor(`${dialog}?.textContent.includes('이 쿼리를 실행할까요?') && ${dialog}.textContent.includes('WHERE가 없어') && ${still}`, "확인 창");
  await page.click(button(dialog, "취소"), "취소");
  await page.waitFor(noDialog, "창 닫힘");
  expect((await page.eval<number>(`${runs}.length`)) === before, "WHERE 없는 DELETE는 먼저 묻고, 취소하면 실행하지 않음");
  await runSql(page, "DELETE FROM people");
  await page.waitFor(`${dialog} && ${still}`, "확인 창");
  await page.click(button(dialog, "실행"), "실행");
  await page.waitFor(`${output}?.includes('영향받은 행 1개')`, "영향받은 행");
  expect(await page.eval<boolean>(`${runs}.length === ${before + 1} && ${runs}.at(-1).confirmed === true`), "확인하면 한 번 실행하고 바뀐 행 수를 보임");

  await askCheck(page);

  await page.click(`document.querySelector('[role="tab"]')`, "채팅 탭");
  await page.waitFor(`!${tab}?.checkVisibility()`, "채팅 탭으로 옮김");
  await page.click(dbTab, "데이터베이스 탭");
  await page.waitFor(`${tab}?.checkVisibility() && ${output}?.includes('영향받은 행 1개') && ${tab}.querySelector('.cm-content').textContent === 'DELETE FROM people'`, "SQL과 결과가 남음");
  expect(true, "다른 탭에 다녀와도 SQL과 결과가 남음");
  await page.reload();
  await page.waitFor(composer(0), "새로고침 뒤 채팅", 20_000);
  await page.click(dbTab, "돌아온 데이터베이스 탭");
  await page.waitFor(`${tab}?.querySelector('.cm-content')?.textContent === 'DELETE FROM people' && ${labelled("접속")}.textContent.includes('시험 DB')`, "새로고침 뒤 탭");
  await Bun.sleep(500);
  expect(await page.eval<boolean>(`!globalThis.__sent.some((m) => ["db.run", "db.tree", "db.more"].includes(m.type)) && !!${button(tab, "목록 불러오기")}`), "다시 열면 탭과 SQL이 돌아오고, 저절로 접속하거나 실행하지 않음");

  await dbChatCheck(page);

  await page.eval(`(() => { const s = JSON.parse(localStorage.getItem("gaon.shell") ?? '{"state":{},"version":0}'); s.state.vimMode = true; localStorage.setItem("gaon.shell", JSON.stringify(s)); })()`);
  await page.reload();
  await page.waitFor(composer(0), "Vim으로 새로고침", 20_000);
  // DB 탭을 그리기 전에는 접속 목록이 없어 탭 이름이 "데이터베이스"다.
  await page.click(`[...document.querySelectorAll('[role="tab"]')].find((t) => /시험 DB|데이터베이스/.test(t.textContent))`, "데이터베이스 탭");
  // 접속 목록이 오기 전의 ⌘I는 열 것이 없어 지나간다.
  await page.waitFor(`${tab}?.querySelector('.cm-vim-panel') && ${labelled("접속")}.textContent.includes('시험 DB')`, "Vim 모드 편집기");
  await page.click(`${tab}.querySelector('.cm-content')`, "SQL 편집기");
  await key(page, "i", "KeyI", 73, META);
  await page.waitFor(`document.activeElement === ${labelled("AI에게 요청")}`, "Vim 모드의 ⌘I");
  await key(page, "Escape", "Escape", 27);
  await page.waitFor(`!${tab}.querySelector('.db-ask') && ${tab}.querySelector('.cm-content').contains(document.activeElement)`, "Esc로 편집기");
  expect(true, "Vim 모드에서도 ⌘I가 열리고 Esc로 편집기에 돌아감");

  await page.click(labelled("접속 삭제"), "접속 삭제");
  await page.waitFor(`${dialog} && ${still}`, "삭제 확인");
  await page.click(button(dialog, "삭제"), "삭제");
  await page.waitFor(`${noDialog} && ${labelled("접속")}.textContent.includes('저장한 접속이 없습니다')`, "접속이 없어짐");
  expect(page.errors.length === 0, "접속을 지우고, 페이지 예외가 없음");
}
