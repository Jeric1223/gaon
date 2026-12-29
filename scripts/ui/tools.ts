// 도구 만들기: 한 문장 → 새 팩 승인 → 채팅 옆 칸에 열림 → 다시 켜도 남음 → 묶어서 저장 → 다른 폴더에 붙이기 → 팩 고르기. 임시 HOME만 쓴다.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const button = (text: string) => `[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === ${JSON.stringify(text)})`;
const dialog = `document.querySelector('[role="dialog"]:not([data-slot="popover-content"])')`;
const settled = `${dialog}?.getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`;
const noDialog = `!document.querySelector('[role="dialog"]') && !document.querySelector('[data-slot="dialog-overlay"]')`;
const toolTab = `[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.includes('16진수 계산기'))`;
/** 도구 탭과 채팅 입력창이 서로 다른 칸에 보인다. */
const beside = `(() => {
  const bodies = [...document.querySelectorAll('.pane-body')];
  const tool = bodies.findIndex((b) => b.querySelector('iframe'));
  const chat = bodies.findIndex((b) => b.querySelector('textarea'));
  return tool !== -1 && chat !== -1 && tool !== chat;
})()`;

const menuItem = (text: string) => `[...document.querySelectorAll('[role="menuitem"]')].find((o) => o.textContent.includes(${JSON.stringify(text)}))`;
const packButton = `[...document.querySelectorAll('[aria-label="팩"]')].find((b) => b.offsetParent)`;

async function packMenu(page: Page, item: string): Promise<void> {
  await page.waitFor(noDialog, "창이 없는 상태");
  await Bun.sleep(100);
  await page.click(packButton, "팩 메뉴");
  await page.waitFor(`${menuItem(item)} && ${menuItem(item)}.closest('[role="menu"]').getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`, item);
  await page.click(menuItem(item), item);
}

async function ask(page: Page, title: string): Promise<void> {
  await page.waitFor(`${dialog}?.textContent.includes(${JSON.stringify(title)}) && ${settled}`, title);
}

async function makeTool(page: Page): Promise<void> {
  await page.waitFor(noDialog, "창이 없는 상태");
  await Bun.sleep(100);
  await page.click(`[...document.querySelectorAll('[aria-label="탭 추가"]')].find((b) => b.offsetParent)`, "+ 단추");
  const option = `[...document.querySelectorAll('[data-slot="popover-content"] [role="option"]')].find((o) => o.textContent.includes('도구 만들기'))`;
  await page.waitFor(option, "도구 만들기 항목");
  await page.click(option, "도구 만들기");
  await page.waitFor(`document.body.textContent.includes('어떤 도구를 만들까요?') && document.activeElement?.tagName === 'TEXTAREA'`, "도구 만들기 화면");
  await page.type("[[make-tool]] 16진수 계산기");
  await page.enter();
}

/** commit 도구와 명령은 하나씩 확인해야 저장 단추가 켜지고, 취소하면 아무것도 저장하지 않는다. */
async function confirmRisks(run: Run, page: Page, other: string): Promise<void> {
  const root = path.join(other, ".gaon/packs");
  const id = (await readdir(root))[0]!;
  const file = path.join(root, id, "pack.json");
  const manifest = JSON.parse(await readFile(file, "utf8")) as { tabs: object[] };
  manifest.tabs.push({ id: "ord", title: "주문 확인", widgets: [{ type: "approvals" }] });
  await writeFile(file, JSON.stringify({ ...manifest, mcp: { shop: { command: "shop-mcp", args: ["serve"], tools: { buy: "commit" } } } }));
  await ask(page, "승인하고 적용");
  await page.click(button("승인하고 적용"), "승인");
  const saved = () => readdir(path.join(run.dir, "home/.gaon/user-packs"));
  const before = (await saved()).length;

  await packMenu(page, "묶어서 저장");
  await ask(page, "도구 묶어서 저장");
  const order = `[...${dialog}.querySelectorAll('label')].find((l) => l.textContent.includes('주문 확인'))?.querySelector('input')`;
  await page.waitFor(order, "묶을 목록");
  await page.click(order, "주문 화면 고르기");
  await page.click(`${dialog}.querySelector('[aria-label="묶음 이름"]')`, "이름 칸");
  await page.type("주문 묶음");
  await page.click(button("다음"), "다음");
  await ask(page, "저장 전 확인");
  expect(await page.eval<boolean>(`['commit 도구: buy', '실행 command: shop-mcp serve'].every((t) => ${dialog}.textContent.includes(t))`), "commit 도구와 명령줄을 보임");
  const off = `${button("저장")}.disabled`;
  const box = (n: number) => `${dialog}.querySelectorAll('input[data-risk]')[${n}]`;
  expect(await page.eval<boolean>(off), "확인 전에는 저장 불가");
  await page.click(box(0), "commit 도구 확인");
  expect(await page.eval<boolean>(off), "하나만 확인하면 저장 불가");
  await page.click(box(1), "명령 확인");
  await page.waitFor(`!${off}`, "모두 확인하면 저장 가능");
  await page.click(button("취소"), "취소");
  await page.waitFor(noDialog, "창 닫힘");
  expect((await saved()).length === before, "취소하면 저장하지 않음");
}

/** 묶어서 저장한 팩을 다른 폴더에 붙이고, 그 폴더에서 팩 고르기 창까지 본다. */
async function bundleAndAttach(run: Run, page: Page): Promise<void> {
  const home = path.join(run.dir, "home");
  await mkdir(path.join(home, "other/.claude/skills/hex"), { recursive: true });
  await writeFile(path.join(home, "other/.claude/skills/hex/SKILL.md"), "원래 있던 스킬\n");
  const other = path.join(home, "other");

  await packMenu(page, "묶어서 저장");
  await ask(page, "도구 묶어서 저장");
  const item = (kind: string) => `${dialog}.querySelector('input[data-item^="${kind}:"]')`;
  await page.waitFor(item("skill"), "묶을 목록");
  await page.click(item("screen"), "화면 고르기");
  await page.click(item("skill"), "스킬 고르기");
  await page.click(`${dialog}.querySelector('[aria-label="묶음 이름"]')`, "이름 칸");
  await page.type("계산기 묶음");
  await page.click(button("다음"), "다음");
  await ask(page, "저장 전 확인");
  await page.click(button("저장"), "저장");
  await ask(page, "'계산기 묶음'을 저장했습니다");
  await page.click(button("확인"), "확인");
  expect(true, "묶어서 저장");

  await page.waitFor(noDialog, "창이 없는 상태");
  await page.click(`[...document.querySelectorAll('[aria-label="폴더 열기"]')].find((b) => b.tagName === 'BUTTON' && b.offsetParent)`, "폴더 열기");
  const input = `document.querySelector('input[aria-label="폴더 경로"]')`;
  await page.waitFor(`${input}?.value`, "폴더 고르기");
  await page.click(input, "경로 칸");
  await page.eval(`${input}.select()`);
  await page.type(other);
  await page.click(button("이 폴더 열기"), "이 폴더 열기");
  await page.waitFor(`!${input} && ${packButton} && !${toolTab}`, "다른 폴더");

  await packMenu(page, "계산기 묶음");
  await ask(page, "덮어쓰지 않았습니다");
  expect(await page.eval<boolean>(`${dialog}.textContent.includes('.claude/skills/hex/')`), "덮어쓰지 않은 스킬을 알림");
  await page.click(button("확인"), "확인");
  await page.waitFor(noDialog, "창 닫힘");
  await Bun.sleep(100);
  await page.click(`[...document.querySelectorAll('.pane-leaf button')].find((b) => b.textContent === '계산기 묶음')`, "팩 칩");
  await page.waitFor(`${menuItem("16진수 계산기")}?.closest('[role="menu"]').getAnimations({ subtree: true }).every((a) => a.playState === 'finished')`, "팩의 화면 목록");
  await page.click(menuItem("16진수 계산기"), "도구 열기");
  await page.waitFor(`!!${toolTab} && !!document.querySelector('.pane-body iframe')`, "다른 폴더에서 도구 화면이 열림");
  expect((await readFile(path.join(other, ".claude/skills/hex/SKILL.md"), "utf8")) === "원래 있던 스킬\n", "원래 있던 스킬은 그대로");

  await packMenu(page, "새 팩 만들기");
  await ask(page, "새 팩 만들기");
  await page.waitFor(`document.activeElement?.tagName === 'INPUT'`, "팩 이름 칸");
  await page.type("둘째");
  await page.click(button("만들기"), "만들기");
  await makeTool(page);
  await ask(page, "어느 팩에 넣을까요?");
  await page.click(button("나중에"), "나중에");
  await packMenu(page, "팩 고르기");
  await ask(page, "어느 팩에 넣을까요?");
  await page.click(button("둘째"), "둘째 고르기");
  await ask(page, "새 스킬: hex-2");
  await page.click(button("확인"), "확인");
  await page.waitFor(noDialog, "창 닫힘");
  expect(true, "다른 폴더에 붙이기 → 나중에 → 팩 메뉴에서 다시 고르기");
  await confirmRisks(run, page, other);
}

export async function toolsCheck(run: Run): Promise<void> {
  const page = await openApp(run);
  await page.waitFor(composer(0), "입력창", 20_000);

  await page.click(`document.querySelector('[aria-label="탭 추가"]')`, "+ 단추");
  const option = `[...document.querySelectorAll('[data-slot="popover-content"] [role="option"]')].find((o) => o.textContent.includes('도구 만들기'))`;
  await page.waitFor(option, "도구 만들기 항목");
  await page.click(option, "도구 만들기");
  await page.waitFor(`document.body.textContent.includes('어떤 도구를 만들까요?') && document.activeElement?.tagName === 'TEXTAREA'`, "도구 만들기 화면");
  await page.type("[[make-tool]] 16진수 계산기");
  await page.enter();

  await page.waitFor(`${dialog}?.textContent.includes('새 팩 추가 확인') && ${settled}`, "새 팩 확인 창");
  expect(!(await page.eval<boolean>(`!!${toolTab}`)), "승인 전에는 도구 탭이 없음");
  await page.click(button("승인하고 적용"), "승인");
  await page.waitFor(`${dialog}?.textContent.includes('새 스킬: hex') && ${settled}`, "새 스킬 알림");
  await page.click(button("확인"), "확인");
  await page.waitFor(`${noDialog} && ${beside}`, "채팅 옆 칸에 도구가 열림");
  expect(await page.eval<boolean>(`document.body.textContent.includes('도구를 만들어 줘')`), "만들던 채팅이 닫히지 않음");

  await page.reload();
  await page.waitFor(`${composer(0)} || ${composer(1)}`, "다시 연 화면", 20_000);
  await page.waitFor(`${beside} && !!${toolTab}`, "다시 켜도 도구 탭이 옆 칸에 남음");
  expect(true, "도구 만들기 → 승인 → 옆 칸 → 다시 열기");
  await bundleAndAttach(run, page);
}
