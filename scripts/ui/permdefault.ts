// 앱을 다시 켠 뒤의 권한 기본값: 저장된 탭(gaon.layout)을 되살려 화면의 선택칸과 서버에 보낸 chat.configure를 본다. 임시 HOME만 쓴다.
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const RECORD = `(() => {
  globalThis.__sent = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) { try { globalThis.__sent.push(JSON.parse(d)); } catch {} return send.call(this, d); };
})()`;

const select = `document.querySelector('select[aria-label="권한 모드"]')`;
const model = `document.querySelector('select[aria-label="모델"]')`;
const tab = (n: number) => `document.querySelectorAll('[role="tab"]')[${n}]`;
const note = `document.querySelector('.composer [role="note"]')?.textContent.includes('직접 고른 가지라 기본 권한으로 시작했습니다')`;
/** 그 채팅에 마지막으로 보낸 권한 모드. 보낸 적이 없으면 "없음". */
const sentMode = (chatId: string) => `(globalThis.__sent.filter((m) => m.type === "chat.configure" && m.chatId === ${JSON.stringify(chatId)}).at(-1)?.settings.permissionMode ?? "없음")`;

/** n번째 탭을 열어 화면의 권한 모드가 want인지, 서버에 보낸 것과 같은지 본다. */
async function shows(page: Page, n: number, chatId: string, want: string, what: string): Promise<void> {
  await page.click(tab(n), `탭 ${n}`);
  await page.waitFor(`${select}?.value === ${JSON.stringify(want)} && ${composer(0)}`, `${what}: 화면 ${want}`);
  const sent = await page.eval<string>(sentMode(chatId));
  expect(want === "default" ? sent === "default" || sent === "없음" : sent === want, `${what} (화면 ${want}, 서버 ${sent})`);
}

export async function permdefaultCheck(run: Run): Promise<void> {
  const page = await openApp(run, { serverEnv: { GAON_SMOKE_OPTIONS: "1", GAON_SMOKE_SEED: "2" }, initScript: RECORD });
  await page.waitFor(`${select} && ${composer(0)}`, "입력창과 권한 선택칸", 20_000);
  const dir = await page.eval<string>(`JSON.parse(localStorage.getItem("gaon.layout")).active`);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "ignore" });
  if (!dir.includes(path.basename(run.dir))) throw new Error("점검 폴더 밖에서는 git을 쓰지 않습니다");
  git("init", "-q");
  await writeFile(path.join(dir, "a.txt"), "1\n");
  git("add", ".");
  git("commit", "-qm", "init");
  git("branch", "other");

  // 기본값을 "전체 허용"으로 두고, 설정 없이 저장된 탭이 있는 상태를 만든다.
  const chats = { list: [{ id: "main" }, { id: "c1", settings: { permissionMode: "default" } }, { id: "c2", sessionId: "perf" }], active: "main" };
  const layout = { dirs: [dir], active: dir, chats: { [dir]: chats } };
  const defaults = { state: { byHarness: { claude: { permissionMode: "bypassPermissions", model: "opus" } } }, version: 0 };
  await page.eval(`(localStorage.setItem("gaon.chatDefaults", ${JSON.stringify(JSON.stringify(defaults))}), localStorage.setItem("gaon.layout", ${JSON.stringify(JSON.stringify(layout))}), localStorage.removeItem("gaon.panes"))`);
  await page.reload();
  await page.waitFor(`document.querySelectorAll('[role="tab"]').length === 3 && ${select}`, "되살린 탭", 20_000);
  await shows(page, 0, "main", "bypassPermissions", "설정 없이 저장된 빈 채팅은 기본값으로 열림");
  expect(await page.eval<boolean>(`${model}.value === "opus"`), "모델 기본값도 넣음");
  await shows(page, 1, "c1", "default", "직접 고른 '매번 묻기'는 유지");
  await shows(page, 2, "c2", "default", "대화가 있는 채팅은 전체 허용으로 바뀌지 않음");

  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "t", code: "KeyT", windowsVirtualKeyCode: 84, modifiers: 4 });
  await page.waitFor(`document.querySelectorAll('[role="tab"]').length === 4`, "⌘T");
  await shows(page, 3, "c3", "bypassPermissions", "⌘T는 기본값");

  // 직접 고른 가지의 worktree 채팅.
  await page.click(`document.querySelector('[aria-label="탭 추가"]')`, "+");
  await page.click(`[...document.querySelectorAll('[role="option"]')].find((o) => o.textContent === "가지 골라 새 채팅 (worktree)")`, "가지 고르기");
  await page.click(`[...document.querySelectorAll('[role="dialog"] [role="option"]')].find((o) => o.textContent.includes("other"))`, "other 가지");
  await page.waitFor(`document.querySelectorAll('[role="tab"]').length === 5 && ${note}`, "이유 안내", 20_000);
  await shows(page, 4, "c4", "default", "직접 고른 가지는 처음부터 전체 허용을 켜지 않음");

  await page.reload();
  await page.waitFor(`document.querySelectorAll('[role="tab"]').length === 5 && ${select}`, "새로고침 뒤 탭", 20_000);
  await shows(page, 0, "main", "bypassPermissions", "새로 읽어도 main은 기본값");
  await shows(page, 1, "c1", "default", "새로 읽어도 고른 값 유지");
  await shows(page, 2, "c2", "default", "새로 읽어도 대화가 있는 채팅은 그대로");
  await shows(page, 3, "c3", "bypassPermissions", "새로 읽어도 ⌘T 채팅은 그대로");
  await shows(page, 4, "c4", "default", "새로 읽어도 고른 가지는 전체 허용 아님");
  expect(await page.eval<boolean>(`!!(${note})`), "이유 안내가 남음");
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "t", code: "KeyT", windowsVirtualKeyCode: 84, modifiers: 4 });
  await page.waitFor(`document.querySelectorAll('[role="tab"]').length === 6`, "새로고침 뒤 ⌘T");
  await shows(page, 5, "c5", "bypassPermissions", "새로 읽은 뒤 ⌘T는 기본값");

  // 설정이 저장되지 않은 채로 남은 고른 가지 채팅도 다시 열 때 서버의 표시로 막는다.
  await page.eval(`(() => { const l = JSON.parse(localStorage.getItem("gaon.layout")); const c = l.chats[l.active].list.find((c) => c.id === "c4"); delete c.settings; delete c.withheld; localStorage.setItem("gaon.layout", JSON.stringify(l)); location.reload(); })()`);
  await Bun.sleep(500);
  await page.waitFor(`document.querySelectorAll('[role="tab"]').length === 6 && ${select}`, "다시 연 탭", 20_000);
  await shows(page, 4, "c4", "default", "설정 없이 저장된 고른 가지 채팅은 전체 허용으로 열리지 않음");
  await page.waitFor(note, "이유 안내");
  // 나머지 여는 길: + 메뉴, 새 worktree, 지난 세션 이어 열기, Claude 터미널. 여는 때와 다시 연 뒤가 같아야 한다.
  const tabs = `document.querySelectorAll('[role="tab"]')`;
  const option = (test: string) => `[...document.querySelectorAll('[role="option"]')].find((o) => ${test})`;
  const fromMenu = async (test: string, what: string) => {
    // 직전에 닫힌 창의 늦은 초점 복원이 새로 연 메뉴를 닫지 않게 잠깐 둔다.
    await Bun.sleep(100);
    await page.click(`document.querySelector('[aria-label="탭 추가"]')`, "+");
    await page.click(option(test), what);
  };
  let n = 6;
  const opened = async (what: string) => {
    await page.waitFor(`${tabs}.length === ${n + 1} && ${select} && ${composer(0)}`, what, 20_000);
    await page.click(tab(n), what);
    await page.waitFor(`${select}?.value === "bypassPermissions"`, `${what}: 기본값`);
    n++;
  };
  await fromMenu(`o.textContent === "Claude"`, "에이전트");
  await opened("+ 메뉴의 에이전트");
  await fromMenu(`o.textContent === "새 채팅 (worktree)"`, "새 worktree");
  await page.click(`[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === "만들기" || b.textContent === "만들고 열기")`, "만들기");
  await opened("새 worktree");
  await fromMenu(`o.textContent.startsWith("perf")`, "지난 세션");
  await opened("지난 세션 이어 열기");
  await page.click(`document.querySelector('[aria-label="탭 추가"]')`, "+");
  await page.click(`document.querySelector('[aria-label="Claude 더 보기"]')`, "Claude 하위 메뉴");
  await page.click(option(`o.textContent === "새 Claude 터미널"`), "Claude 터미널");
  const termModes = `JSON.stringify(globalThis.__sent.filter((m) => m.type === "term.open" && m.agent && !m.agent.chat).map((m) => m.agent.settings?.permissionMode ?? "없음"))`;
  await page.waitFor(`${termModes} === '["bypassPermissions"]'`, "Claude 터미널의 기본값");
  expect(true, "+ 메뉴·새 worktree·지난 세션·Claude 터미널은 열 때 기본값");

  await page.reload();
  await page.waitFor(`${tabs}.length === ${n + 1}`, "다시 연 탭", 20_000);
  for (const [at, chatId, what] of [[6, "c6", "+ 메뉴"], [7, "c7", "새 worktree"], [8, "c8", "지난 세션"]] as const) await shows(page, at, chatId, "bypassPermissions", `다시 연 뒤 ${what}`);
  await page.click(tab(n), "Claude 터미널 탭");
  // 다시 연 터미널은 term.open을 한 번 더 보낼 수 있다. 모두 같은 설정이어야 한다.
  await page.waitFor(`(() => { const m = JSON.parse(${termModes}); return m.length > 0 && m.every((x) => x === "bypassPermissions"); })()`, "다시 연 Claude 터미널");
  expect(true, "다시 연 Claude 터미널은 같은 설정");
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}
