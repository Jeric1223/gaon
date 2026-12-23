import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { closeHandler, closeWarning, quitAfter, shouldHide, type Unfinished } from "./closeGuard";

test("목표가 돌고 있으면 창을 닫아도 숨기기만 한다. 앱 종료는 막지 않는다", () => {
  expect(shouldHide(1, false)).toBe(true);
  expect(shouldHide(0, false)).toBe(false);
  expect(shouldHide(1, true)).toBe(false);
});

const none: Unfinished = { drafts: 0, responding: 0, goals: 0, terminals: 0 };

test("잃을 것이 없으면 종료는 묻지 않는다", () => {
  expect(closeWarning("quit", none)).toBeNull();
});

test("이유가 여럿이면 한 창에 모두 적는다", () => {
  const w = closeWarning("quit", { drafts: 2, responding: 1, goals: 1, terminals: 3 })!;
  for (const line of ["저장하지 않은 편집 2개", "응답 중인 채팅 1개", "진행 중인 목표 1개", "실행 중인 터미널 3개"]) expect(w.detail).toContain(line);
  expect(w).toMatchObject({ buttons: ["취소", "종료"], defaultId: 0, cancelId: 0 });
  expect(closeWarning("quit", { ...none, drafts: 1 })!.detail).not.toContain("터미널 0개");
});

test("새로고침은 이유가 없어도 묻고, 초안이 있으면 적는다", () => {
  expect(closeWarning("reload", none)!.buttons).toEqual(["취소", "새로고침"]);
  expect(closeWarning("reload", { ...none, drafts: 1 })!.detail).toContain("저장하지 않은 편집 1개");
});

function setup(state: Partial<Unfinished> = {}) {
  const log: string[] = [];
  let quitting = false;
  let answer = (_ok: boolean) => {};
  const win = { hide: () => log.push("hide"), show: () => log.push("show"), close: () => log.push("close") };
  const onClose = closeHandler(win, {
    state: () => ({ ...none, ...state }),
    quitting: () => quitting,
    cancelQuit: () => void (quitting = false),
    quit: () => log.push("quit"),
    ask: () => (log.push("ask"), new Promise<boolean>((r) => (answer = r))),
  });
  /** close 이벤트를 한 번 보낸다. 막았으면 true. */
  const close = () => {
    let prevented = false;
    onClose({ preventDefault: () => void (prevented = true) });
    return prevented;
  };
  const reply = async (ok: boolean) => (answer(ok), await Promise.resolve(), await Promise.resolve());
  return { log, close, reply, quit: () => void (quitting = true), quitting: () => quitting };
}

test("잃을 것이 없으면 창을 그대로 닫는다", () => {
  const t = setup();
  expect(t.close()).toBe(false);
  expect(t.log).toEqual([]);
});

test("초안이 있으면 막고 묻는다. 확인하면 닫고, 두 번째 close는 통과한다", async () => {
  const t = setup({ drafts: 1 });
  expect(t.close()).toBe(true);
  expect(t.log).toEqual(["show", "ask"]);
  await t.reply(true);
  expect(t.log).toEqual(["show", "ask", "close"]);
  expect(t.close()).toBe(false);
});

test("종료 중에 확인하면 종료를 잇고, 취소하면 종료 표시를 되돌린다", async () => {
  const t = setup({ drafts: 1 });
  t.quit();
  t.close();
  await t.reply(false);
  expect(t.quitting()).toBe(false);
  expect(t.log).toEqual(["show", "ask"]);
  t.quit();
  expect(t.close()).toBe(true);
  await t.reply(true);
  expect(t.log.at(-1)).toBe("quit");
});

test("묻는 창이 떠 있으면 또 띄우지 않는다", () => {
  const t = setup({ drafts: 1 });
  expect(t.close()).toBe(true);
  expect(t.close()).toBe(true);
  expect(t.log.filter((x) => x === "ask")).toHaveLength(1);
});

test("목표가 도는 중의 창 닫기는 묻지 않고 숨긴다(잃는 것이 없다)", () => {
  const t = setup({ goals: 1, drafts: 1 });
  expect(t.close()).toBe(true);
  expect(t.log).toEqual(["hide"]);
});

test("서버는 종료가 확정된 뒤(will-quit)에 닫는다. before-quit에서 닫으면 취소해도 서버가 죽는다", () => {
  const main = readFileSync(new URL("./main.ts", import.meta.url), "utf8");
  expect(main).toContain('app.on("will-quit", quitAfter(');
  expect(main).toContain('win.on("close", closeHandler(');
});

test("종료는 정리가 끝난 뒤에 한다. 정리가 실패하거나 멈춰도 끝낸다", async () => {
  const run = async (close: () => Promise<unknown>, timeoutMs?: number) => {
    const log: string[] = [];
    quitAfter(close, () => log.push("exit"), timeoutMs)({ preventDefault: () => log.push("prevent") });
    await new Promise((r) => setTimeout(r, 5));
    log.push("5ms");
    await new Promise((r) => setTimeout(r, 40));
    return log;
  };
  expect(await run(async () => new Promise((r) => setTimeout(r, 20)))).toEqual(["prevent", "5ms", "exit"]);
  expect(await run(async () => Promise.reject(new Error("x")))).toEqual(["prevent", "exit", "5ms"]);
  expect(await run(() => new Promise(() => {}), 20)).toEqual(["prevent", "5ms", "exit"]);
});
