// 분업을 시작할 때 정한 완료 검사 명령과 권한 방식이 모든 하위 작업에 쓰이는지. 임시 저장소와 가짜 비서만 쓴다.
import { execFileSync } from "node:child_process";
import { readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const bar = `document.querySelector('.squad-bar')`;
const button = (scope: string, label: string) => `[...(${scope}?.querySelectorAll('button') ?? [])].find((b) => b.textContent === ${JSON.stringify(label)})`;

export async function squadCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  const home = path.join(await realpath(run.dir), "home");
  const work = path.join(home, "gaon");
  const git = (...args: string[]) => void execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: work, env: { PATH: process.env.PATH, HOME: home } });
  git("init", "-q");
  await writeFile(path.join(work, "a.txt"), "a\n");
  git("add", "a.txt");
  git("commit", "-qm", "init");

  await page.click(composer(0), "입력창");
  await page.type("/goal 두 가지 하기");
  await page.enter();
  const start = `document.querySelector('.goal-start')`;
  await page.waitFor(start, "목표 설정 상자");
  await page.click(`${start}.querySelector('input[type="checkbox"]')`, "분업");
  await page.click(button(start, "나누기"), "나누기");
  await page.waitFor(`${bar}?.querySelector('.squad-approve')`, "승인 목록", 20_000);
  const radios = `${bar}.querySelectorAll('input[type="radio"]')`;
  expect(await page.eval<boolean>(`${radios}.length === 2 && ${radios}[0].checked && ${bar}.querySelector('[aria-label="완료 검사 명령"]').value === ''`), "승인 화면의 기본은 권한을 내가 승인하고 완료 검사 없음");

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
}
