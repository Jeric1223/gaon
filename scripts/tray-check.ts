// `bun run check:tray`: 실제 Electron을 임시 HOME으로 띄워 메뉴 막대·창 닫기·종료를 확인한다(모델은 부르지 않는다).
// 메인 프로세스는 inspector로 들여다본다. 앱에 점검용 코드를 넣지 않으려는 것이다.
import path from "node:path";
import { type Run, withRun } from "./smoke/run";
import { expect } from "./ui/common";

const ROOT = path.resolve(import.meta.dirname, "..");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let pid = 0;

async function until<T>(f: () => T | Promise<T>, what: string): Promise<NonNullable<T>> {
  for (let i = 0; i < 100; i++) {
    const v = await f();
    if (v) return v as NonNullable<T>;
    await sleep(100);
  }
  throw new Error(`시간 초과: ${what}`);
}

async function check(run: Run): Promise<void> {
  // 사용자의 키체인·앱 데이터는 쓰지 않는다.
  const args = ["--inspect=0", `--user-data-dir=${run.dir}/data`, "--use-mock-keychain", ROOT];
  const child = run.spawn(path.join(ROOT, "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"), args, {
    cwd: ROOT,
    env: { PATH: process.env.PATH, HOME: run.dir, TMPDIR: run.dir, SHELL: "/bin/sh", LANG: "ko_KR.UTF-8", GAON_DEV_MEMORY_SECRETS: "1" },
  });
  pid = child.pid ?? 0;
  console.log(`Electron pid ${pid}, HOME=${run.dir}, GAON_DEV_MEMORY_SECRETS=1`);
  let log = "";
  child.stdout?.on("data", (d) => (log += d));
  child.stderr?.on("data", (d) => (log += d));

  const ws = new WebSocket(await until(() => /ws:\/\/\S+/.exec(log)?.[0], "Electron inspector"));
  await new Promise((r) => (ws.onopen = r));
  run.defer(() => ws.close());
  let seq = 0;
  const waiting = new Map<number, (m: any) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    waiting.get(m.id)?.(m);
  };
  const cdp = async (method: string, params: object) => {
    const m = await new Promise<any>((r) => {
      waiting.set(++seq, r);
      ws.send(JSON.stringify({ id: seq, method, params }));
    });
    const error = m.error?.message ?? m.result.exceptionDetails?.exception?.description;
    if (error) throw new Error(error);
    return m.result;
  };
  const pre = `const E = process.getBuiltinModule("module").createRequire(${JSON.stringify(`${ROOT}/package.json`)})("electron"); const win = E.BrowserWindow.getAllWindows()[0];`;
  const main = async (code: string) => (await cdp("Runtime.evaluate", { expression: `(async () => { ${pre} ${code} })()`, awaitPromise: true, returnByValue: true })).result.value;
  const page = (code: string) => main(`return await win.webContents.executeJavaScript(${JSON.stringify(code)});`);
  /** 메인에 살아 있는 cls 객체 전부에 fn을 부른다(fn의 this가 배열). */
  const live = async (cls: string, fn: string, arg?: string) => {
    const proto = (await cdp("Runtime.evaluate", { expression: `(() => { ${pre} return E.${cls}.prototype; })()` })).result.objectId;
    const { objects } = await cdp("Runtime.queryObjects", { prototypeObjectId: proto });
    return (await cdp("Runtime.callFunctionOn", { objectId: objects.objectId, functionDeclaration: fn, arguments: [{ value: arg }], returnByValue: true })).result.value;
  };
  const trays = (): Promise<{ title: string; width: number }[]> => live("Tray", "function () { return this.flatMap((t) => { try { return [{ title: t.getTitle(), width: t.getBounds().width }]; } catch { return []; } }); }");
  const pick = (label: string): Promise<boolean> => live("Menu", "function (l) { const i = this.flatMap((m) => { try { return m.items ?? []; } catch { return []; } }).filter((i) => i.label === l).pop(); i?.click(); return !!i; }", label);
  const visible = () => main("return win.isVisible();");
  const asked = () => main("return globalThis.__asked;");
  const status = (s: object) => page(`window.gaon.setStatus(${JSON.stringify({ badge: 0, responding: 0, goals: 0, drafts: 0, ...s })})`).then(() => sleep(200));

  await until(() => main(`return !!win && !win.webContents.isLoading() && await win.webContents.executeJavaScript("!!window.gaon?.setTray && document.body.innerText.length > 0");`), "화면");
  const [tray, ...more] = await trays();
  expect(!!tray && more.length === 0 && tray.width > 0 && tray.title === "", "메뉴 막대 아이콘이 하나 생기고 평소에는 글자가 없음");
  expect(await main(`const i = E.nativeImage.createFromPath(${JSON.stringify(path.join(ROOT, "dist/main/trayTemplate.png"))}); return !i.isEmpty() && i.isTemplateImage() && i.getScaleFactors().includes(2);`), "빌드한 아이콘이 템플릿 이미지이고 2배 크기도 있음");

  await page(`window.gaon.setTray([{ kind: "waiting", workspaceId: "/w", chatId: "a", title: "app · 가" }, { kind: "working", workspaceId: "/w", chatId: "b", title: "app · 나" }, { kind: "approve" }])`);
  await until(async () => (await trays())[0]?.title === "!1 · 1", "글자 갱신");
  await page(`window.gaon.setTray("나쁜 값")`);
  await sleep(200);
  expect((await trays())[0]?.title === "!1 · 1", "IPC로 받은 수를 보여 주고 모양이 틀린 값은 버림");

  await main("win.hide();");
  expect(!(await visible()) && (await pick("가온 열기")), "창을 숨긴 뒤 '가온 열기'를 고름");
  await until(visible, "창 다시 표시");
  await main("win.hide();");
  await page("window.gaon.showWindow()");
  await until(visible, "알림을 누른 뒤 창 표시");
  expect(true, "알림을 눌러 창을 요청하면 숨긴 창이 다시 뜸");
  await page("void window.gaon.onReveal((x) => (window.__got = x))");
  await main("win.hide();");
  await pick("app · 가");
  const got = (await until(() => page("window.__got"), "고른 채팅")) as { workspaceId: string; chatId: string };
  expect(got.workspaceId === "/w" && got.chatId === "a" && (await visible()), "채팅을 고르면 숨긴 창이 뜨고 화면이 그 채팅을 받음");

  await main("globalThis.__asked = 0; E.dialog.showMessageBox = async () => (globalThis.__asked++, { response: 0 });");
  await status({ responding: 1 });
  await pick("종료");
  await until(async () => (await asked()) === 1, "종료 확인 창");
  expect(child.exitCode === null && (await visible()), "'종료'는 확인 창을 거치고, 취소하면 계속 돎");
  await main("win.close();");
  await until(async () => (await asked()) === 2, "닫기 확인 창");
  expect(child.exitCode === null && (await visible()), "응답 중에 창을 닫으면 전처럼 묻고, 취소하면 그대로임");
  // 목표는 서버가 세므로 창이 보낸 수로는 꾸밀 수 없다. 한 시간 뒤로 예약한 목표를 둔다(그 전에 끝나 모델을 부르지 않는다).
  await status({});
  const reserved = await page(`new Promise((resolve) => {
    const at = new URLSearchParams(location.hash.slice(1));
    const ws = (window.__goal = new WebSocket("ws://127.0.0.1:" + at.get("port") + "/ws?token=" + encodeURIComponent(at.get("token"))));
    const send = (m) => ws.send(JSON.stringify(m));
    setTimeout(() => resolve("시간 초과"), 8000);
    ws.onopen = () => send({ type: "workspace.open" });
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === "workspace.ready") send({ type: "chat.open", workspaceId: (window.__w = m.workspaceId), chatId: "tray", harness: "claude" });
      else if (m.type === "chat.ready" && m.chatId === "tray") send({ type: "goal.start", workspaceId: window.__w, chatId: "tray", text: "점검", startAt: Date.now() + 3600000 });
      else if (m.type === "goal.update") resolve(m.goal.status);
      else if (m.type === "error") resolve(m.message);
    };
  })`);
  expect(reserved === "scheduled", `목표를 예약함(${reserved})`);
  await main("win.close();");
  await until(async () => !(await visible()), "창 숨김");
  expect((await asked()) === 2 && child.exitCode === null, "목표가 도는 중에 창을 닫으면 전처럼 묻지 않고 숨김");
  // 그 연결이 끊기면 목표도 멈춰 잃을 것이 없다.
  await page("window.__goal.close()");
  await sleep(500);
  expect(!/^.*(Error:|실패|Uncaught).*$/m.test(log), "Electron 출력에 오류 없음");
  void pick("종료").catch(() => {});
  // inspector가 붙어 있으면 Node가 떨어질 때까지 끝나지 않는다("Waiting for the debugger to disconnect").
  await until(() => /Waiting for the debugger/.test(log), "종료 시작");
  ws.close();
  await until(() => child.exitCode !== null, "앱 종료");
  expect(child.exitCode === 0, "잃을 것이 없으면 '종료'로 바로 끝남(코드 0)");
}

try {
  await withRun({ timeoutMs: 55_000, prefix: "/tmp/gaon-tray-" }, check);
  // 남은 프로세스가 있으면 withRun이 실패로 알린다.
  console.log(`✓ 띄운 프로세스 그룹 ${pid}이 모두 끝남`);
  console.log("tray 점검 통과");
} catch (e) {
  console.error(`tray 점검 실패: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
}
process.exit();
