// 작업 모드 고르기·설정 편집과 빈 입력창의 ⇧↑/⇧↓. 제품과 같은 빌드에서 확인한다.
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect, pane } from "./common";

const pick = (label: string) => `document.querySelector('select[aria-label="${label}"]')`;
const mode = pick("작업 모드");
const values = `JSON.stringify([${mode}?.value, ${pick("모델")}?.value, ${pick("추론 강도")}?.value, ${pick("권한 모드")}?.value])`;
// 서버로 보낸 chat.configure를 적어 둔다.
const RECORD = `(() => { const send = WebSocket.prototype.send; WebSocket.prototype.send = function (d) { try { const m = JSON.parse(d); if (m.type === "chat.configure") (globalThis.__sent ??= []).push(m.settings); } catch {} return send.call(this, d); }; })()`;
const META = 4;
const SHIFT = 8;

async function arrow(page: Page, key: "ArrowUp" | "ArrowDown"): Promise<void> {
  for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: key === "ArrowUp" ? 38 : 40, modifiers: SHIFT });
}
/** select는 값을 넣고 change를 알린다(headless에서는 목록을 눌러 고를 수 없다). */
const choose = (page: Page, label: string, value: string) =>
  page.eval(`(() => { const el = ${pick(label)}; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
const shows = (page: Page, want: string[], what: string) => page.waitFor(`${values} === ${JSON.stringify(JSON.stringify(want))}`, what).then(() => expect(true, what));
async function settings(page: Page): Promise<void> {
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: ",", code: "Comma", windowsVirtualKeyCode: 188, modifiers: META });
  await page.waitFor(`document.querySelector('[data-slot="work-modes"]')`, "설정의 작업 모드");
}
const button = (text: string) => `[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === '${text}')`;
const back = button("앱으로 돌아가기");

export async function modesCheck(run: Run): Promise<void> {
  const page = await openApp(run, { serverEnv: { GAON_SMOKE_OPTIONS: "1" }, initScript: RECORD });
  await page.waitFor(`${mode} && ${composer(0)}`, "작업 모드 선택칸", 20_000);
  await shows(page, ["", "default", undefined as unknown as string, "default"], "처음은 직접 설정");

  await choose(page, "권한 모드", "acceptEdits");
  await choose(page, "작업 모드", "설계");
  await shows(page, ["설계", "opus", "high", "acceptEdits"], "모드를 고르면 모델·강도만 바뀌고 권한 모드는 그대로");
  const sent = await page.eval<string>(`JSON.stringify(globalThis.__sent.at(-1))`);
  expect(sent === JSON.stringify({ permissionMode: "acceptEdits", model: "opus", effort: "high" }), `서버에 보낸 설정 ${sent}`);

  await page.click(composer(0), "입력창");
  await arrow(page, "ArrowDown");
  await shows(page, ["", "opus", "medium", "acceptEdits"], "⇧↓로 한 단계 내리면 직접 설정");
  await arrow(page, "ArrowUp");
  await arrow(page, "ArrowUp");
  await shows(page, ["설계", "opus", "high", "acceptEdits"], "⇧↑는 위 끝에서 멈춤");
  for (const text of ["글", "/", "@"]) {
    await page.eval(`${composer(0)}.select()`);
    await page.type(text);
    await arrow(page, "ArrowDown");
    await new Promise((r) => setTimeout(r, 100));
    expect(await page.eval<boolean>(`${pick("추론 강도")}.value === "high"`), `입력창에 "${text}"가 있으면 강도를 바꾸지 않음`);
    await page.eval(`${composer(0)}.select()`);
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await page.waitFor(`${composer(0)}.value === ""`, "입력창 비우기");
  }

  await settings(page);
  await page.click(button("Claude 작업 모드 추가"), "추가");
  await page.type("설계");
  await choose(page, "모드 모델", "sonnet");
  await page.click(button("저장"), "저장");
  await page.waitFor(`document.querySelector('[role="alert"]')?.textContent.includes("같은 이름")`, "겹친 이름 거절");
  expect(true, "겹친 이름은 저장하지 않음");
  await page.eval(`document.querySelector('[aria-label="모드 이름"]').select()`);
  await page.type("가벼움");
  await page.click(button("저장"), "저장");
  await page.waitFor(`document.querySelector('[data-mode="가벼움"]')`, "추가한 모드");
  await page.click(button("가벼움 수정"), "수정");
  await choose(page, "모드 추론 강도", "low");
  await page.click(button("저장"), "저장");
  await page.waitFor(`document.querySelector('[data-mode="가벼움"]')?.textContent.includes("낮음")`, "수정한 강도");
  expect(true, "설정에서 추가·수정");

  // 목록에 없는 모델을 담은 모드.
  await page.eval(`(() => { const s = JSON.parse(localStorage.getItem("gaon.workModes")); s.state.byHarness.claude.push({ name: "옛 모델", model: "old-model" }); localStorage.setItem("gaon.workModes", JSON.stringify(s)); })()`);
  await page.reload();
  await page.waitFor(`${mode} && ${composer(0)}`, "새로고침", 20_000);
  const old = await page.eval<{ disabled: boolean; text: string }>(`(() => { const o = [...${mode}.options].find((o) => o.value === "옛 모델"); return { disabled: o.disabled, text: o.textContent }; })()`);
  expect(old.disabled && old.text.includes("모델 목록에 old-model 없음"), `고를 수 없는 모드는 이유를 보임 (${old.text})`);
  expect(await page.eval<boolean>(`[...${mode}.options].some((o) => o.value === "가벼움" && !o.disabled)`), "추가한 모드는 다시 읽어도 남음");

  await settings(page);
  for (const name of ["설계", "구현", "빠른 수정", "검증", "가벼움", "옛 모델"]) await page.click(button(`${name} 삭제`), `${name} 삭제`);
  await page.click(back, "돌아가기");
  await page.reload();
  await page.waitFor(`${pick("모델")} && ${pane(0)}.querySelector('textarea:not([disabled])')`, "다시 읽기", 20_000);
  expect(await page.eval<boolean>(`!${mode}`), "모두 지우면 다시 읽어도 되살리지 않고 선택칸을 숨김");
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}
