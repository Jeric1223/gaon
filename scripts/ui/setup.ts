// worktree 준비 설정 창: 저장한 것만 임시 HOME의 파일에 남고, 다시 열면 그대로 보인다. 잘못된 값은 저장하지 않는다.
// 이어서 worktree 채팅을 열면 저장한 준비가 돌고, 실패하면 출력과 "다시 시도"가 보인다. 임시 저장소만 쓴다.
import { execFileSync } from "node:child_process";
import { readdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const dialog = `document.querySelector('[role="dialog"]')`;
const field = (label: string) => `document.querySelector('[role="dialog"] [aria-label="${label}"]')`;
const button = (label: string) => `[...(${dialog}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === ${JSON.stringify(label)})`;
const opener = `[...document.querySelectorAll('button')].find((b) => b.textContent === 'worktree 준비')`;

async function openDialog(page: Page): Promise<void> {
  await page.click(opener, "worktree 준비");
  await page.waitFor(`${field("준비 명령")} && !${field("준비 명령")}.disabled && ${dialog}.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`, "설정 창");
}
async function fill(page: Page, label: string, text: string): Promise<void> {
  await page.click(field(label), label);
  await page.eval(`void ${field(label)}.select()`);
  await page.type(text);
}

export async function setupCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  const file = path.join(await realpath(run.dir), "home", ".gaon", "worktree-setup.json");
  const saved = async () => Object.values(JSON.parse(await readFile(file, "utf8").catch(() => "{}")));

  await openDialog(page);
  await fill(page, "준비 명령", "bun install");
  await fill(page, "복사할 파일", ".env.local");
  expect((await saved()).length === 0, "저장을 누르기 전에는 아무것도 저장하지 않음");
  await page.click(button("저장"), "저장");
  await page.waitFor(`${dialog}.textContent.includes('저장했습니다')`, "저장 알림");
  expect(JSON.stringify(await saved()) === JSON.stringify([{ command: "bun install", files: [".env.local"] }]), "적은 그대로 저장됨");

  await fill(page, "복사할 파일", "../밖.env");
  await page.click(button("저장"), "저장");
  await page.waitFor(`[...${dialog}.querySelectorAll('[role="alert"]')].some((e) => e.textContent.includes('상대 경로만') && e.checkVisibility())`, "거부 이유");
  expect((await page.eval<string>(`${field("복사할 파일")}.value`)) === "../밖.env" && JSON.stringify(await saved()).includes(".env.local"), "저장소 밖 경로는 이유를 보여 주고 저장하지 않으며, 고치던 글은 남음");

  await page.click(button("닫기"), "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");
  await openDialog(page);
  await page.waitFor(`${field("준비 명령")}.value === 'bun install' && ${field("복사할 파일")}.value === '.env.local'`, "저장한 값");
  expect(true, "다시 열면 저장한 값이 보임");
  await page.click(button("닫기"), "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");

  await prepareCheck(run, page);
}

const card = `document.querySelector('.setup-card')`;
// 닫히는 창의 배경막은 창보다 늦게 사라지며 그사이의 클릭을 먹는다.
const uncovered = `!document.querySelector('[data-slot="dialog-overlay"]')`;

async function prepareCheck(run: Run, page: Page): Promise<void> {
  const home = path.join(await realpath(run.dir), "home");
  const work = path.join(home, "gaon");
  const git = (...args: string[]) => void execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: work, env: { PATH: process.env.PATH, HOME: home } });
  git("init", "-q");
  await writeFile(path.join(work, ".gitignore"), ".env.local\n");
  git("add", ".gitignore");
  git("commit", "-qm", "init");
  await writeFile(path.join(work, ".env.local"), "TOKEN=1\n");

  await openDialog(page);
  await fill(page, "준비 명령", 'echo 설치하는 중; test -e "$HOME/fixed"');
  await fill(page, "복사할 파일", ".env.local");
  await page.click(button("저장"), "저장");
  await page.waitFor(`${dialog}.textContent.includes('저장했습니다')`, "저장 알림");
  await page.click(button("닫기"), "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");

  await page.eval(`void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`);
  const item = `[...document.querySelectorAll('[role="option"]')].find((e) => e.textContent.includes('새 채팅 (worktree)'))`;
  await page.waitFor(`${item} && ${dialog}.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`, "명령 팔레트");
  await page.click(item, "새 채팅 (worktree)");
  const create = `[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === '만들기' && !b.disabled)`;
  await page.waitFor(`${create} && ${dialog}.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`, "새 worktree 창");
  await page.click(create, "만들기");
  await page.waitFor(`${card}?.getAttribute('role') === 'alert' && ${card}.checkVisibility()`, "준비 실패", 20_000);
  expect(await page.eval<boolean>(`${card}.textContent.includes('종료 코드 1') && ${card}.querySelector('pre').textContent.includes('설치하는 중') && !${composer(0)}`), "준비가 실패하면 이유와 출력이 보이고 채팅은 열리지 않음");

  await writeFile(path.join(home, "fixed"), "");
  await page.waitFor(uncovered, "팔레트 배경막 사라짐");
  await page.click(`[...${card}.querySelectorAll('button')].find((b) => b.textContent === '다시 시도')`, "다시 시도");
  await page.waitFor(`!${card} && ${composer(0)}`, "채팅 열림", 20_000);
  const copied = (await readdir(path.join(home, ".gaon", "worktrees"), { recursive: true })).find((f) => f.endsWith(".env.local"));
  expect(!!copied && (await readFile(path.join(home, ".gaon", "worktrees", copied), "utf8")) === "TOKEN=1\n", "다시 시도하면 준비를 마치고 채팅이 열리며, 파일이 worktree에 복사됨");

  // data-slot이 없으면 styles.css의 기본 버튼 모양(채운 배경·좌우 여백)이 입혀져 아이콘이 틀 밖으로 밀린다.
  const pencil = `document.querySelector('[aria-label$="이름 바꾸기"]')`;
  await page.waitFor(`!!${pencil}`, "이름 바꾸기 버튼");
  const look = await page.eval<string>(`(({ paddingLeft, height, backgroundColor }) => [paddingLeft, height, backgroundColor].join(' '))(getComputedStyle(${pencil}))`);
  expect(look === "0px 20px rgba(0, 0, 0, 0)", `worktree 이름 바꾸기 버튼은 배경·여백 없는 아이콘 버튼 (${look})`);

  await askCheck(page, home, git);
}

/** 직접 고른 가지: 명령과 파일을 그대로 보여 주고 묻는다. 거절하면 실행 없이 열고, 승인하면 실행한다. */
async function askCheck(page: Page, home: string, git: (...args: string[]) => void): Promise<void> {
  const command = 'echo x >> "$HOME/asked"';
  const ran = () => readFile(path.join(home, "asked"), "utf8").catch(() => "");
  await openDialog(page);
  await fill(page, "준비 명령", command);
  await page.click(button("저장"), "저장");
  await page.waitFor(`${dialog}.textContent.includes('저장했습니다')`, "저장 알림");
  await page.click(button("닫기"), "닫기");
  await page.waitFor(`!${dialog}`, "창 닫힘");

  const ask = `[...document.querySelectorAll('.setup-card')].find((c) => c.checkVisibility() && c.textContent.includes('실행할까요'))`;
  const press = (label: string) => page.click(`[...${ask}.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(label)})`, label);
  const pick = async (branch: string) => {
    git("branch", branch);
    await page.eval(`void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`);
    const option = (text: string) => `[...document.querySelectorAll('[role="option"]')].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}))`;
    const settled = `${dialog}.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`;
    await page.waitFor(`${option("가지 골라 새 채팅")} && ${settled}`, "명령 팔레트");
    await page.click(option("가지 골라 새 채팅"), "가지 골라 새 채팅");
    await page.waitFor(`${option(branch)} && ${settled}`, "가지 목록");
    await page.click(option(branch), branch);
    await page.waitFor(`!!${ask} && ${uncovered}`, "실행할지 물음", 20_000);
  };

  await pick("other-a");
  expect(await page.eval<boolean>(`${ask}.querySelector('[aria-label="실행할 명령"]').textContent === ${JSON.stringify(command)} && ${ask}.querySelector('[aria-label="복사할 파일 목록"]').textContent === '.env.local' && !${composer(0)}`), "직접 고른 가지는 명령과 파일을 그대로 보여 주고 묻기 전에는 열지 않음");
  expect((await ran()) === "", "답하기 전에는 실행하지 않음");
  await press("실행하지 않고 열기");
  await page.waitFor(`!${ask} && ${composer(0)}`, "채팅 열림", 20_000);
  expect((await ran()) === "", "거절하면 실행 없이 채팅이 열림");

  await pick("other-b");
  await press("실행하고 열기");
  await page.waitFor(`!${ask} && ${composer(0)}`, "채팅 열림", 20_000);
  expect((await ran()) === "x\n", "승인하면 한 번 실행하고 채팅이 열림");
}
