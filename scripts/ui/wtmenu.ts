// 사이드바 worktree 줄의 오른쪽 클릭 메뉴: 이름 바꾸기와 삭제. 임시 저장소와 임시 HOME만 쓴다.
import { execFileSync } from "node:child_process";
import { access, readdir, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const dialog = `document.querySelector('[role="dialog"]')`;
const menu = `document.querySelector('[role="menu"]')`;
const head = (label: string) => `[...document.querySelectorAll('[data-slot="wt-head"]')].find((h) => h.querySelector('[data-slot="wt-row"] span span')?.textContent === ${JSON.stringify(label)})`;
const row = (label: string) => `${head(label)}?.querySelector('[data-slot="wt-row"]')`;
const item = (text: string) => `[...(${menu}?.querySelectorAll('[role="menuitem"]') ?? [])].find((m) => m.textContent === ${JSON.stringify(text)})`;
const button = (text: string) => `[...(${dialog}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === ${JSON.stringify(text)})`;
const settled = `${dialog}?.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`;
const uncovered = `!${dialog} && !document.querySelector('[data-slot="dialog-overlay"]')`;
const tabs = `document.querySelectorAll('[role="tab"]').length`;

async function rightClick(page: Page, element: string, what: string): Promise<void> {
  await page.waitFor(element, what);
  const at = await page.eval<{ x: number; y: number }>(`(() => { const el = ${element}; el.scrollIntoView({ block: "nearest" }); const r = el.getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, ...at, button: "right", clickCount: 1 });
}

async function key(page: Page, name: string, code: number, modifiers = 0): Promise<void> {
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: code, modifiers });
}

async function newWorktree(page: Page, label: string): Promise<void> {
  await page.waitFor(uncovered, "창이 없는 상태");
  await page.eval(`void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`);
  const option = `[...document.querySelectorAll('[role="option"]')].find((e) => e.textContent.includes('새 채팅 (worktree)'))`;
  await page.waitFor(`${option} && ${settled}`, "명령 팔레트");
  await page.click(option, "새 worktree 채팅");
  await page.waitFor(`${button("만들기")} && ${settled}`, "새 worktree 창");
  await page.type(label);
  await page.click(button("만들기"), "만들기");
  await page.waitFor(`${row(label)} && ${uncovered}`, `${label} 줄`, 20_000);
  await page.waitFor(composer(0), "입력창", 20_000);
}

async function askRemove(page: Page, label: string): Promise<void> {
  await page.waitFor(uncovered, "창이 없는 상태");
  await rightClick(page, row(label), `${label} 줄`);
  await page.click(item("삭제…"), "삭제…");
  await page.waitFor(`${dialog}?.textContent.includes('worktree 삭제') && ${settled}`, "확인 창");
}

export async function wtmenuCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  const home = path.join(await realpath(run.dir), "home");
  const work = path.join(home, "gaon");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: work, env: { PATH: process.env.PATH, HOME: home }, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  await writeFile(path.join(work, ".gitignore"), ".env\n");
  git("add", ".gitignore");
  git("commit", "-qm", "init");
  // 앱은 화면을 열 때 가지 이름을 읽는다. 저장소를 만들기 전에 읽었을 수 있어 다시 연다.
  await page.reload();
  await page.waitFor(`${row("main")} && ${composer(0)}`, "가지 이름", 20_000);
  const root = path.join(home, ".gaon", "worktrees", "gaon");
  const folders = async () => (await readdir(root).catch(() => [] as string[])).sort();
  const exists = (p: string) => access(p).then(() => true, () => false);

  await newWorktree(page, "첫째");
  const [first] = await folders();
  await newWorktree(page, "둘째");
  const second = (await folders()).find((n) => n !== first)!;

  // 기본 묶음에는 메뉴(삭제)가 없다.
  await rightClick(page, row("main"), "기본 줄");
  await new Promise((r) => setTimeout(r, 300));
  expect(!(await page.eval<boolean>(`!!${menu}`)), "기본 묶음에는 삭제가 없음");

  await rightClick(page, row("첫째"), "첫째 줄");
  await page.waitFor(`${item("이름 바꾸기")} && ${item("삭제…")}`, "메뉴");
  expect(true, "오른쪽 클릭에 이름 바꾸기와 삭제가 뜸");
  await key(page, "Escape", 27);
  await page.waitFor(`!${menu} && document.activeElement === ${row("첫째")}`, "닫으면 줄로 돌아감");

  await key(page, "F10", 121, 8);
  await page.waitFor(item("이름 바꾸기"), "Shift+F10 메뉴");
  await page.click(item("이름 바꾸기"), "이름 바꾸기");
  const input = `document.querySelector('input[aria-label="worktree 이름"]')`;
  await page.waitFor(`document.activeElement === ${input}`, "이름 칸");
  await new Promise((r) => setTimeout(r, 300));
  expect(await page.eval<boolean>(`document.activeElement === ${input}`), "키보드로 열고, 이름 칸에 초점이 남음");
  await key(page, "Escape", 27);
  await page.waitFor(row("첫째"), "이름 그대로");

  await askRemove(page, "첫째");
  expect(await page.eval<boolean>(`${dialog}.textContent.includes('커밋은 남습니다') && ${dialog}.textContent.includes('.env·node_modules')`), "남는 것과 함께 지워지는 것을 알림");
  await page.click(button("취소"), "취소");
  await page.waitFor(uncovered, "창 닫힘");
  expect((await folders()).length === 2, "취소하면 아무것도 지우지 않음");

  await writeFile(path.join(root, first!, "new.txt"), "n\n");
  const open = await page.eval<number>(tabs);
  await askRemove(page, "첫째");
  await page.waitFor(`${dialog}.textContent.includes('커밋하지 않은 변경') && ${button("탭을 닫고 삭제")}.disabled`, "변경이 있으면 이유");
  await page.click(button("취소"), "취소");
  await page.waitFor(uncovered, "창 닫힘");
  expect((await exists(path.join(root, first!))) && (await page.eval<number>(tabs)) === open, "변경이 있으면 거부하고 탭도 그대로");
  await rm(path.join(root, first!, "new.txt"));
  await writeFile(path.join(root, first!, ".env"), "A=1\n");

  await askRemove(page, "첫째");
  await page.waitFor(`${button("탭을 닫고 삭제")} && !${button("탭을 닫고 삭제")}.disabled`, "탭을 닫고 삭제");
  await page.click(button("탭을 닫고 삭제"), "탭을 닫고 삭제");
  await page.waitFor(`!${head("첫째")} && ${uncovered}`, "줄이 사라짐", 20_000);
  expect(!(await exists(path.join(root, first!))) && (await page.eval<number>(tabs)) === open - 1, "탭을 닫고 폴더를 지움");
  expect(git("branch", "--list", `gaon/${first}`).includes(`gaon/${first}`), "가지는 남음");

  // 탭이 없는 worktree는 바로 "삭제".
  await page.click(`document.querySelector('[role="tab"][aria-selected="true"]')?.parentElement?.querySelector('[aria-label$="닫기"]')`, "둘째 탭 닫기");
  await page.waitFor(`${tabs} === ${open - 2}`, "탭 닫힘");
  await askRemove(page, "둘째");
  await page.click(button("삭제"), "삭제");
  await page.waitFor(`!${head("둘째")} && ${uncovered}`, "줄이 사라짐", 20_000);
  expect(!(await exists(path.join(root, second))) && git("branch", "--list", `gaon/${second}`).includes(second), "오른쪽 클릭으로 지우고 가지는 남음");
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}
