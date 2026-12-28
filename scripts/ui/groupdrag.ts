// 사이드바의 워크스페이스를 끌어 그룹에 넣고 뺀다. Chrome의 실제 끌기(가로채서 놓는 곳을 정함)로 본다. 임시 HOME만 쓴다.
import { mkdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { openApp } from "../smoke/app";
import type { Page } from "../smoke/chrome";
import type { Run } from "../smoke/run";
import { composer, expect } from "./common";

const RECORD = `(() => {
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) { globalThis.__ws = this; return send.call(this, d); };
})()`;

const row = (name: string) => `[...document.querySelectorAll('[data-slot="ws-row"], [data-slot="ws-card-head"]')].find((r) => r.textContent.trim().startsWith(${JSON.stringify(name)}))`;
const section = (name: string) => `[...document.querySelectorAll('[data-slot="ws-group-section"]')].find((s) => s.querySelector('[data-slot="group-fold"] .truncate').textContent === ${JSON.stringify(name)})`;
const head = (name: string) => `${section(name)}?.querySelector('[data-slot="group-fold"]')`;
const ungroup = `document.querySelector('[data-slot="ws-ungroup"]')`;
const dialog = `document.querySelector('[role="dialog"]')`;
const groupOf = `Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem("gaon.groups") ?? '{"state":{"groupOf":{}}}').state.groupOf).map(([d, g]) => [d.split("/").pop(), g]).sort())`;
const is = (want: Record<string, string>) => `JSON.stringify(${groupOf}) === ${JSON.stringify(JSON.stringify(Object.fromEntries(Object.entries(want).sort())))}`;
const active = `document.querySelector('[data-slot="ws-card-head"]')?.textContent.trim()`;
const over = `[...document.querySelectorAll('[data-drop-over]')]`;

const center = (page: Page, el: string) => page.eval<{ x: number; y: number }>(`(() => { const e = ${el}; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.x + Math.min(r.width / 2, 60), y: r.y + r.height / 2 }; })()`);
const mouse = (page: Page, type: string, at: { x: number; y: number }) => page.send("Input.dispatchMouseEvent", { type, ...at, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
const dragEvent = (page: Page, type: string, at: { x: number; y: number }, data: unknown) => page.send("Input.dispatchDragEvent", { type, ...at, data });

/** 요소를 실제 마우스로 눌러 끌기 시작하고, Chrome이 만든 끌기 값을 받는다. */
async function pickUp(page: Page, from: string): Promise<{ data: unknown; at: { x: number; y: number } }> {
  await page.waitFor(from, "끌 줄");
  const at = await center(page, from);
  const intercepted = page.next<{ data: unknown }>("Input.dragIntercepted");
  await mouse(page, "mousePressed", at);
  await mouse(page, "mouseMoved", { x: at.x + 12, y: at.y + 4 });
  const { data } = await Promise.race([intercepted, Bun.sleep(3000).then(() => Promise.reject(new Error("확인 실패: 끌기가 시작되지 않음")))]);
  return { data, at };
}

async function hover(page: Page, to: string, data: unknown): Promise<{ x: number; y: number }> {
  await page.waitFor(to, "놓을 곳");
  const at = await center(page, to);
  for (const type of ["dragEnter", "dragOver"]) await dragEvent(page, type, at, data);
  return at;
}

/** 활성 카드 왼쪽 가장자리의 화면. 속성만 있고 카드 배경에 덮여 안 보이는 강조를 잡는다. */
async function cardEdge(page: Page): Promise<string> {
  const at = await page.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-slot="ws-card-head"]').parentElement.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2 }; })()`);
  await Bun.sleep(200);
  return (await page.send<{ data: string }>("Page.captureScreenshot", { format: "png", clip: { x: at.x, y: at.y - 8, width: 2, height: 16, scale: 1 } })).data;
}

/** from을 끌어 to에 놓는다. to는 끌기를 시작한 뒤에 생기는 요소일 수 있다. */
async function drag(page: Page, from: string, to: string, highlighted = true): Promise<void> {
  const { data } = await pickUp(page, from);
  const at = await hover(page, to, data);
  if (highlighted) await page.waitFor(`${over}.length === 1 && ${over}[0].contains(${to})`, "놓일 곳 강조");
  else expect((await page.eval<number>(`${over}.length`)) === 0, "놓아도 그대로인 곳은 강조하지 않음");
  await dragEvent(page, "drop", at, data);
  await mouse(page, "mouseReleased", at);
  await page.waitFor(`${over}.length === 0 && !${ungroup}`, "끌기 끝");
}

async function name(page: Page, text: string | null): Promise<void> {
  await page.waitFor(`${dialog}?.textContent.includes("새 그룹") && ${dialog}.contains(document.activeElement) && ${dialog}.getAnimations({ subtree: true }).every((a) => a.playState === "finished")`, "새 그룹 이름 창");
  if (text === null) await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  else {
    await page.type(text);
    await page.enter();
  }
  await page.waitFor(`!${dialog}`, "창 닫힘");
}

export async function groupdragCheck(run: Run): Promise<void> {
  const home = path.join(run.dir, "home");
  const page = await openApp(run, { initScript: RECORD });
  await page.waitFor(composer(0), "입력창", 20_000);
  for (const n of ["alpha", "beta", "gamma"]) {
    await mkdir(path.join(home, n));
    await page.eval(`globalThis.__ws.send(JSON.stringify({ type: "workspace.open", dir: ${JSON.stringify(await realpath(path.join(home, n)))} }))`);
    await page.waitFor(row(n), n);
  }
  await page.send("Input.setInterceptDrags", { enabled: true });
  await page.waitFor(`${active} === "gamma"`, "마지막에 연 폴더가 활성");

  const still = await cardEdge(page);
  const lifted = await pickUp(page, row("alpha"));
  const onCard = await hover(page, row("gamma"), lifted.data);
  await page.waitFor(`${over}.length === 1`, "활성 카드 위");
  expect((await cardEdge(page)) !== still, "펼쳐진 활성 카드 위에서도 강조가 화면에 보임");
  await dragEvent(page, "dragCancel", onCard, lifted.data);
  await mouse(page, "mouseReleased", onCard);
  await page.waitFor(`${over}.length === 0 && !${ungroup}`, "끌기 취소");

  // 새 그룹: 취소하면 그대로, 이름을 적으면 둘이 함께.
  await drag(page, row("alpha"), row("beta"));
  await name(page, null);
  expect(await page.eval<boolean>(is({})), "새 그룹을 취소하면 아무것도 바뀌지 않음");
  await drag(page, row("alpha"), row("beta"));
  await name(page, "work");
  await page.waitFor(is({ alpha: "work", beta: "work" }), "새 그룹");
  expect((await page.eval<string>(active)) === "gamma", "그룹에 없는 워크스페이스 위에 놓으면 새 그룹. 끌기만 해서는 전환되지 않음");

  // 펼친 활성 카드는 폴더 이름 줄을 끈다. 머리말에 놓는다.
  await drag(page, row("gamma"), head("work"));
  await page.waitFor(is({ alpha: "work", beta: "work", gamma: "work" }), "머리말에 놓기");
  expect(true, "활성 카드의 이름 줄을 그룹 머리말에 놓으면 그 그룹에 들어감");

  // 모든 폴더가 그룹에 있어도 빼기 자리가 보인다.
  const extra = await page.eval<number>(`document.querySelectorAll('[data-slot="ws-drop-folder"]').length`);
  await drag(page, row("gamma"), ungroup);
  await page.waitFor(is({ alpha: "work", beta: "work" }), "빼기");
  expect(true, `"그룹에서 빼기"에 놓으면 빠짐 (그때 그룹 밖 폴더 ${extra}개)`);

  // 다른 그룹을 만들고 옮긴다. 그룹 안의 줄에 놓아도 그 그룹이다.
  await drag(page, row("gamma"), row("gaon"));
  await name(page, "home");
  await page.waitFor(is({ alpha: "work", beta: "work", gamma: "home", gaon: "home" }), "둘째 그룹");
  expect(!(await page.eval<boolean>(`!!${ungroup}`)), "끌지 않을 때는 빼기 자리가 없음");
  const all = await pickUp(page, row("alpha"));
  await page.waitFor(`${ungroup} && !document.querySelector('[data-slot="ws-drop-folder"]')`, "모두 그룹에 있어도 빼기 자리");
  await dragEvent(page, "dragCancel", all.at, all.data);
  await mouse(page, "mouseReleased", all.at);
  await page.waitFor(`!${ungroup}`, "끌기 끝");
  expect(true, "모든 폴더가 그룹에 있어도 끄는 동안 빼기 자리가 보임");
  await drag(page, row("alpha"), row("gamma"));
  await page.waitFor(is({ alpha: "home", beta: "work", gamma: "home", gaon: "home" }), "옮기기");
  expect(true, "다른 그룹에 있던 것은 옮겨짐");

  // 접힌 그룹.
  await page.send("Input.setInterceptDrags", { enabled: false });
  await page.click(head("work"), "그룹 접기");
  await page.waitFor(`${head("work")}.getAttribute("aria-expanded") === "false"`, "접힘");
  await page.send("Input.setInterceptDrags", { enabled: true });
  await drag(page, row("alpha"), head("work"));
  await page.waitFor(is({ alpha: "work", beta: "work", gamma: "home", gaon: "home" }), "접힌 그룹에 놓기");
  expect(await page.eval<boolean>(`${head("work")}.getAttribute("aria-expanded") === "false"`), "접힌 그룹에 놓아도 접힌 채");

  // 바뀌지 않는 경우: 자기 그룹, Esc(끌기 취소), 밖.
  const before = { alpha: "work", beta: "work", gamma: "home", gaon: "home" };
  await drag(page, row("gamma"), head("home"), false);
  const cancel = await pickUp(page, row("gamma"));
  const at = await hover(page, ungroup, cancel.data);
  await dragEvent(page, "dragCancel", at, cancel.data);
  await mouse(page, "mouseReleased", at);
  await page.waitFor(`!${ungroup} && ${over}.length === 0`, "취소하면 끌기 표시를 걷음");
  await drag(page, row("gamma"), `document.querySelector('.tab-strip')`, false);
  expect(await page.eval<boolean>(is(before)), "자기 그룹·취소·밖에 놓으면 아무것도 바뀌지 않음");
  expect(await page.eval<boolean>(`${composer(0)}.value === ""`), "놓아도 입력창에 글이 들어가지 않음");
  await drag(page, row("gamma"), composer(0), false);
  expect(await page.eval<boolean>(`${composer(0)}.value === ""`), "입력창에 놓아도 글이 들어가지 않음");

  // 파인더의 파일과 탭 줄의 탭은 받지 않는다.
  const file = path.join(await realpath(home), "f.txt");
  await writeFile(file, "x\n");
  const files = { items: [], files: [file], dragOperationsMask: 1 };
  const drop = await hover(page, head("home"), files);
  expect((await page.eval<number>(`${over}.length`)) === 0 && !(await page.eval<boolean>(`!!${ungroup}`)), "파일 끌기는 강조하지 않음");
  await dragEvent(page, "drop", drop, files);
  const tab = await pickUp(page, `document.querySelector('[role="tab"]').parentElement`);
  const onHead = await hover(page, head("home"), tab.data);
  expect((await page.eval<number>(`${over}.length`)) === 0, "탭 끌기는 강조하지 않음");
  await dragEvent(page, "drop", onHead, tab.data);
  await mouse(page, "mouseReleased", onHead);
  expect(await page.eval<boolean>(is(before)), "파일·탭을 놓아도 그룹이 그대로");
  // 탭 끌기는 그대로다: 본문 오른쪽에 놓으면 새 칸.
  await page.send("Input.setInterceptDrags", { enabled: false });
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "t", code: "KeyT", windowsVirtualKeyCode: 84, modifiers: 4 });
  await page.waitFor(`document.querySelectorAll('[role="tab"]').length === 2`, "둘째 탭");
  await page.send("Input.setInterceptDrags", { enabled: true });
  const moving = await pickUp(page, `document.querySelectorAll('[role="tab"]')[1].parentElement`);
  await page.waitFor(`document.querySelector('.pane-drop')`, "탭 놓을 자리");
  const edge = await page.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('.pane-drop').getBoundingClientRect(); return { x: r.right - 20, y: r.y + r.height / 2 }; })()`);
  for (const type of ["dragEnter", "dragOver", "drop"]) await dragEvent(page, type, edge, moving.data);
  await mouse(page, "mouseReleased", edge);
  await page.waitFor(`document.querySelectorAll('.pane-leaf').length === 2`, "새 칸");
  expect(true, "탭 끌기는 그대로 동작");

  // 그냥 누르면 전환한다.
  await page.send("Input.setInterceptDrags", { enabled: false });
  await page.click(row("beta") + ` ?? ${head("work")}`, "work 펼치기");
  await page.click(row("beta"), "beta");
  await page.waitFor(`${active} === "beta"`, "눌러서 전환");
  expect(true, "그냥 누르면 지금처럼 전환");

  await page.reload();
  await page.waitFor(`${section("home")} && ${section("work")}`, "새로고침 뒤 그룹", 20_000);
  expect(await page.eval<boolean>(is(before)), "새로 읽어도 유지");
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}

const names = `[...document.querySelectorAll('[data-slot="ws-row"], [data-slot="ws-card-head"]')].map((r) => ['alpha', 'beta', 'gamma', 'gaon'].find((n) => r.textContent.trim().startsWith(n))).join()`;

/** from을 끌어 to의 위(top)나 아래 가장자리에 놓는다. 놓기 전에 그 자리의 선을 확인한다. */
async function dragEdge(page: Page, from: string, to: string, side: "before" | "after"): Promise<void> {
  const { data } = await pickUp(page, from);
  await page.waitFor(to, "놓을 곳");
  const at = await page.eval<{ x: number; y: number }>(`(() => { const r = ${to}.closest('[data-slot="ws-drop-folder"], [data-slot="ws-drop-item"]').getBoundingClientRect(); return { x: r.x + 60, y: ${side === "before" ? "r.top + 3" : "r.bottom - 3"} }; })()`);
  for (const type of ["dragEnter", "dragOver"]) await dragEvent(page, type, at, data);
  await page.waitFor(`document.querySelector('[data-drop-place="${side}"]')?.contains(${to}) && ${over}.length === 1`, "순서를 바꿀 자리의 선");
  await dragEvent(page, "drop", at, data);
  await mouse(page, "mouseReleased", at);
  await page.waitFor(`${over}.length === 0 && !${ungroup}`, "끌기 끝");
}

/** 사이드바의 순서 바꾸기: 그룹 밖·그룹 안에서 끌기, 메뉴, 새로고침 뒤 유지. */
export async function wsorderCheck(run: Run): Promise<void> {
  const home = path.join(run.dir, "home");
  const page = await openApp(run, { initScript: RECORD });
  await page.waitFor(composer(0), "입력창", 20_000);
  for (const n of ["alpha", "beta", "gamma"]) {
    await mkdir(path.join(home, n));
    await page.eval(`globalThis.__ws.send(JSON.stringify({ type: "workspace.open", dir: ${JSON.stringify(await realpath(path.join(home, n)))} }))`);
    await page.waitFor(row(n), n);
  }
  await page.send("Input.setInterceptDrags", { enabled: true });
  await page.waitFor(`${names} === "gaon,alpha,beta,gamma"`, "연 순서");

  await dragEdge(page, row("beta"), row("gaon"), "before");
  await page.waitFor(`${names} === "beta,gaon,alpha,gamma"`, "위 가장자리에 놓기");
  await dragEdge(page, row("beta"), row("alpha"), "after");
  await page.waitFor(`${names} === "gaon,alpha,beta,gamma"`, "아래 가장자리에 놓기");
  await dragEdge(page, row("gamma"), row("alpha"), "before");
  await page.waitFor(`${names} === "gaon,gamma,alpha,beta"`, "펼쳐진 카드 옮기기");
  expect(await page.eval<boolean>(is({})), "그룹 밖에서 가장자리에 놓으면 새 그룹 없이 순서만 바뀜");

  // 가운데에 놓으면 지금처럼 새 그룹. 그 안에서 순서를 바꾼다.
  await drag(page, row("alpha"), row("beta"));
  await name(page, "work");
  await page.waitFor(`${names} === "alpha,beta,gaon,gamma"`, "그룹 안은 정한 순서");
  await dragEdge(page, row("beta"), row("alpha"), "before");
  await page.waitFor(`${names} === "beta,alpha,gaon,gamma"`, "그룹 안 순서");
  expect(await page.eval<boolean>(is({ alpha: "work", beta: "work" })), "그룹 안에서 순서를 바꿔도 그룹은 그대로");

  // 끌지 않고 메뉴로.
  await page.send("Input.setInterceptDrags", { enabled: false });
  await page.click(`${row("gamma")}.parentElement.querySelector('[data-slot="ws-group"]')`, "gamma 메뉴");
  await page.click(`[...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent === "위로 옮기기")`, "위로 옮기기");
  await page.waitFor(`${names} === "beta,alpha,gamma,gaon"`, "메뉴로 옮기기");
  expect(true, "메뉴의 위로 옮기기");

  await page.reload();
  await page.waitFor(`${names} === "beta,alpha,gamma,gaon"`, "새로고침 뒤 순서", 20_000);
  expect(true, "새로고침해도 순서가 유지됨");
  expect(page.errors.length === 0, `페이지 예외 없음 ${page.errors.join()}`);
}
