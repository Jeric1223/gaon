// 설정 > 스킬: 프로젝트 스킬을 모든 곳으로 올리고 다시 내린다. 임시 HOME만 쓴다.
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const button = (label: string) => `document.querySelector('[aria-label="${label}"]')`;
const named = (text: string) => `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '${text}')`;

export async function skillscopeCheck(run: Run): Promise<void> {
  const home = path.join(run.dir, "home");
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);
  const project = path.join(await realpath(home), "gaon", ".claude", "skills", "weekly");
  await mkdir(project, { recursive: true });
  await writeFile(path.join(project, "SKILL.md"), "---\nname: weekly\ndescription: 주간보고\n---\n\n정리한다\n");
  await page.click(named("설정"), "설정");
  await page.click(named("스킬"), "스킬 항목");
  await page.click(button("weekly 모든 곳에서 쓰기"), "올리기");
  await page.waitFor(button("weekly 이 프로젝트만으로"), "모든 곳 목록");
  const shared = path.join(home, ".gaon", "shared-skills", "home", ".claude", "skills", "weekly", "SKILL.md");
  expect(existsSync(shared) && !existsSync(project), "모든 곳으로 올리면 스킬 폴더가 옮겨짐");
  await page.click(button("weekly 이 프로젝트만으로"), "내리기");
  await page.waitFor(button("weekly 모든 곳에서 쓰기"), "프로젝트 목록");
  expect(existsSync(path.join(project, "SKILL.md")) && !existsSync(shared), "다시 내리면 프로젝트로 돌아옴");
  const origin = path.join(await realpath(home), "origin-skill.md");
  await writeFile(origin, "---\nname: linked\ndescription: 링크 스킬\n---\n\n처음\n");
  const linked = path.join(path.dirname(project), "linked");
  await mkdir(linked, { recursive: true });
  await symlink(origin, path.join(linked, "SKILL.md"));
  await page.click(named("앱으로 돌아가기"), "돌아가기");
  await page.click(named("설정"), "설정");
  await page.click(named("스킬"), "스킬 항목");
  await page.click(button("linked 모든 곳에서 쓰기"), "링크 스킬 올리기");
  await page.waitFor(`document.querySelector('[data-slot="skill-links"]')?.textContent.includes(${JSON.stringify(origin)})`, "원본 경로 확인");
  expect(existsSync(linked), "확인 전에는 옮기지 않음");
  await page.click(named("복사해서 쓰기"), "복사");
  await page.waitFor(button("linked 이 프로젝트만으로"), "모든 곳 목록");
  expect(!existsSync(linked) && existsSync(origin), "복사해 올리고 원본은 남김");
  await writeFile(origin, "---\nname: linked\ndescription: 링크 스킬\n---\n\n고침\n");
  await page.click(named("앱으로 돌아가기"), "돌아가기");
  await page.click(named("설정"), "설정");
  await page.click(named("스킬"), "스킬 항목");
  await page.click(button("linked 다시 가져오기"), "다시 가져오기");
  await page.waitFor(`!${button("linked 다시 가져오기")}`, "최신");
  const copy = path.join(home, ".gaon", "shared-skills", "home", ".claude", "skills", "linked", "SKILL.md");
  expect((await readFile(copy, "utf8")).includes("고침"), "원본 수정이 반영됨");
  expect(page.errors.length === 0, "페이지 예외 없음");
}
