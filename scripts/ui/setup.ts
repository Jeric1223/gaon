// worktree 준비 설정 창: 저장한 것만 임시 HOME의 파일에 남고, 다시 열면 그대로 보인다. 잘못된 값은 저장하지 않는다.
import { readFile, realpath } from "node:fs/promises";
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
}
