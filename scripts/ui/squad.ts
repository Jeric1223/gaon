// 분업을 시작할 때 정한 완료 검사 명령과 권한 방식이 모든 하위 작업에 쓰이는지, 끝난 뒤 비교하고 눌러서만 합치는지.
// 임시 저장소와 가짜 비서만 쓴다.
import { execFileSync } from "node:child_process";
import { readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const bar = `document.querySelector('.squad-bar')`;
const button = (scope: string, label: string) => `[...(${scope}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === ${JSON.stringify(label)})`;

export async function squadCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  const home = path.join(await realpath(run.dir), "home");
  const work = path.join(home, "gaon");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: work, env: { PATH: process.env.PATH, HOME: home }, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "t");
  git("config", "user.email", "t@t");
  await writeFile(path.join(work, "a.txt"), "a\n");
  git("add", "a.txt");
  git("commit", "-qm", "init");

  await page.click(composer(0), "입력창");
  await page.type("/goal 두 가지 하기");
  await page.enter();
  const start = `document.querySelector('.goal-start')`;
  await page.waitFor(start, "목표 설정 상자");
  // 남은 금액 줄은 서버 답이 온 뒤에 생겨 상자 높이가 바뀐다. 그 뒤에 누른다.
  await page.waitFor(`${start}.textContent.includes('오늘 남은 금액 $20.00')`, "남은 금액");
  await page.click(`${start}.querySelector('input[type="checkbox"]')`, "분업");
  // 하루 상한($20)보다 큰 비용 상한은 나누기 전에 막고, 설정에 다녀와도 적던 것이 남는다.
  const cap = `${start}.querySelector('input[type="number"]')`;
  await page.click(cap, "전체 비용 상한");
  await page.type("50");
  await page.waitFor(`${start}.textContent.includes('오늘 남은 금액 $20.00') && ${button(start, "나누기")}.disabled`, "남은 금액보다 큰 상한은 막힘");
  await page.click(button(start, "하루 상한 설정 열기"), "설정 열기");
  await page.waitFor(`document.querySelector('[aria-label="하루 비용 상한"]')`, "비서 설정");
  await page.click(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('앱으로 돌아가기'))`, "앱으로");
  await page.waitFor(`${cap}?.value === '50' && ${start}.querySelector('input[type="checkbox"]').checked && ${start}.textContent.includes('두 가지 하기')`, "적던 것이 남음");
  await page.click(button(start, "남은 금액으로 낮추기"), "낮추기");
  await page.waitFor(`${cap}.value === '20' && !${button(start, "나누기")}.disabled`, "낮추면 나눌 수 있음");
  await page.click(button(start, "나누기"), "나누기");
  await page.waitFor(`${bar}?.querySelector('.squad-approve')`, "승인 목록", 20_000);
  const radios = `${bar}.querySelectorAll('input[type="radio"]')`;
  expect(await page.eval<boolean>(`${radios}.length === 2 && ${radios}[0].checked && ${bar}.querySelector('[aria-label="완료 검사 명령"]').value === ''`), "승인 화면의 기본은 권한을 내가 승인하고 완료 검사 없음");

  const total = `${bar}.querySelector('[aria-label="전체 비용 상한"]')`;
  await page.click(total, "전체 비용 상한");
  await page.type("0");
  await page.waitFor(`${total}.value === '200' && ${bar}.textContent.includes('오늘 남은 금액 $20.00') && ${button(bar, "2개 시작")}.disabled`, "승인 화면에서도 큰 상한은 막힘");
  await page.click(button(bar, "남은 금액으로 낮추기"), "낮추기");
  await page.waitFor(`${total}.value === '20' && !${button(bar, "2개 시작")}.disabled`, "낮추면 시작할 수 있음");

  const command = 'pwd >> "$HOME/verified"';
  await page.click(`${radios}[1]`, "권한까지 맡기기");
  await page.waitFor(`${bar}.querySelector('.squad-approve').textContent.includes('모든 하위 작업의 권한')`, "경고");
  await page.click(`${bar}.querySelector('[aria-label="완료 검사 명령"]')`, "완료 검사 명령");
  await page.type(command);
  await page.click(button(bar, "2개 시작"), "2개 시작");
  await page.waitFor(`${bar}?.querySelector('.squad-verdict')`, "종합 판단", 30_000);
  const dirs = (await readFile(path.join(home, "verified"), "utf8")).trim().split("\n").map((d) => path.basename(d)).sort();
  expect(dirs.join() === "one,two", "완료 검사가 하위 작업마다 그 worktree에서 돎");
  expect(await page.eval<boolean>(`${bar}.textContent.includes('권한까지 비서에게 맡김') && ${bar}.textContent.includes(${JSON.stringify(`완료 검사: ${command}`)})`), "시작한 뒤에도 적용한 값이 보임");

  await mergeCheck(page, home, work, git);
}

const dialog = `document.querySelector('.squad-compare')`;
const settled = `${dialog}?.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`;

async function mergeCheck(page: Page, home: string, work: string, git: (...args: string[]) => string): Promise<void> {
  const worktree = path.join(home, ".gaon", "worktrees", "gaon");
  // 가짜 작업 채팅은 파일을 고치지 않으므로 하위 작업의 결과를 여기서 만든다.
  await writeFile(path.join(worktree, "one", "a.txt"), "a\nfrom one\n");
  await writeFile(path.join(worktree, "one", "new.txt"), "new\n");
  await writeFile(path.join(worktree, "two", "a.txt"), "a\nfrom two\n");
  const head = git("rev-parse", "HEAD");
  const open = async (name: string) => {
    await page.click(`document.querySelector('[aria-label="${name} 비교"]')`, `${name} 비교`);
    await page.waitFor(`${dialog}?.querySelector('.squad-files') && ${settled}`, "비교 창", 20_000);
  };
  const merge = button(dialog, "main에 합치기");
  const close = async () => {
    await page.click(button(dialog, "닫기"), "닫기");
    await page.waitFor(`!${dialog} && !document.querySelector('[data-slot="dialog-overlay"]')`, "창 닫힘");
  };

  await open("one");
  const list = await page.eval<string>(`[...${dialog}.querySelectorAll('.squad-files li')].map((li) => li.textContent).join('|')`);
  expect(list === "수정a.txt커밋 안 됨|추가new.txt커밋 안 됨" && (await page.eval<boolean>(`${dialog}.querySelector('.squad-compare-into').textContent.includes('gaon/one → main')`)), "합칠 가지·받을 가지·파일 목록을 보여 줌");
  expect(git("rev-parse", "HEAD") === head, "비교를 봐도 현재 가지는 그대로");
  await page.click(merge, "main에 합치기");
  await page.waitFor(`${dialog}.textContent.includes('main에 합쳤습니다')`, "합친 알림", 20_000);
  expect(git("rev-parse", "HEAD") !== head && (await readFile(path.join(work, "new.txt"), "utf8")) === "new\n" && (await page.eval<boolean>(`${merge}.disabled`)), "누르면 합치고, 합친 것은 다시 누를 수 없음");
  await close();
  expect(await page.eval<boolean>(`${bar}.textContent.includes('main에 합침')`), "작업 목록에 합쳤다고 표시");

  const merged = git("rev-parse", "HEAD");
  await open("two");
  await page.waitFor(`${dialog}.textContent.includes('합치면 충돌합니다: a.txt')`, "충돌 표시");
  expect((await page.eval<boolean>(`${merge}.disabled`)) && git("rev-parse", "HEAD") === merged && git("status", "--porcelain", "--untracked-files=no") === "", "충돌하면 알려 주고 합칠 수 없으며 현재 폴더는 그대로");
}
