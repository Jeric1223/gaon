// 설치된 Chrome을 화면 없이 띄워 DevTools 프로토콜로 조종한다(새 패키지 없이). 사용자가 쓰는 Chrome과는 프로필·프로세스가 따로다.
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Run } from "./run";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Page {
  goto(url: string): Promise<void>;
  reload(): Promise<void>;
  /** 페이지 안에서 식을 계산해 값을 돌려준다. */
  eval<T>(expression: string): Promise<T>;
  /** 식이 참이 될 때까지 기다린다. 끝내 거짓이면 what을 담아 실패한다. */
  waitFor(expression: string, what: string, timeoutMs?: number): Promise<void>;
  /** 요소(식의 값)의 가운데를 실제 마우스로 누른다. */
  click(element: string, what: string): Promise<void>;
  /** 초점이 있는 곳에 글을 넣는다. */
  type(text: string): Promise<void>;
  enter(): Promise<void>;
  /** 요소 가운데에서 휠을 굴린다(음수 = 위로). */
  wheel(element: string, deltaY: number): Promise<void>;
  /** DevTools 프로토콜을 직접 부른다(측정용). */
  send<T = any>(method: string, params?: object): Promise<T>;
  /** 다음에 오는 DevTools 이벤트의 값(끌기 가로채기처럼 보내기 전에 부른다). */
  next<T = any>(method: string): Promise<T>;
  /** 페이지에서 잡히지 않은 예외. */
  errors: string[];
}

export async function openChrome(run: Run): Promise<Page> {
  const profile = path.join(run.dir, "chrome");
  const child = run.spawn(
    process.env.CHROME_PATH ?? CHROME,
    ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", "--password-store=basic", "--disable-breakpad", "--disable-crash-reporter", "--disable-background-networking", "--disable-component-update", "--disable-features=MacAppCodeSignClone", "--window-size=1280,800", "about:blank"],
    // macOS의 Chrome은 TMPDIR이 아니라 MAC_CHROMIUM_TMPDIR을 본다.
    { env: { PATH: process.env.PATH, HOME: run.dir, TMPDIR: run.dir, MAC_CHROMIUM_TMPDIR: run.dir } },
  );
  child.stderr?.resume();
  child.stdout?.resume();
  let port = "";
  for (let i = 0; i < 200 && !port; i++) {
    port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8").catch(() => "")).split("\n")[0]!;
    if (!port) {
      if (child.exitCode !== null) break;
      await sleep(50);
    }
  }
  if (!port) throw new Error(`Chrome을 띄우지 못했습니다(경로: ${process.env.CHROME_PATH ?? CHROME})`);
  const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((t) => t.type === "page");
  if (!target) throw new Error("Chrome에 열린 페이지가 없습니다");

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error("Chrome DevTools에 연결하지 못했습니다"));
  });
  run.defer(() => socket.close());
  let seq = 0;
  const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  const errors: string[] = [];
  const events = new Map<string, (params: any) => void>();
  socket.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    events.get(m.method)?.(m.params);
    events.delete(m.method);
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.reject(new Error(m.error.message));
    else w.resolve(m.result);
  };
  const send = <T = any>(method: string, params: object = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send("Runtime.enable");
  await send("Page.enable");

  const evaluate = async <T>(expression: string): Promise<T> => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value as T;
  };
  const waitFor = async (expression: string, what: string, timeoutMs = 8000) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      // 새로고침 도중에는 계산할 문맥이 잠깐 없다.
      if (await evaluate<boolean>(`!!(${expression})`).catch(() => false)) return;
      await sleep(50);
    }
    const body = await evaluate<string>("document.body?.innerText.slice(0, 600)").catch(() => "");
    throw new Error(`확인 실패: ${what}\n--- 화면 글 ---\n${body}${errors.length ? `\n--- 페이지 예외 ---\n${errors.join("\n")}` : ""}`);
  };
  const key = (type: string) => send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });

  const center = (element: string) =>
    evaluate<{ x: number; y: number }>(`(() => { const el = ${element}; el.scrollIntoView({ block: "nearest" }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);

  return {
    errors,
    send,
    next: (method) => new Promise((resolve) => events.set(method, resolve)),
    eval: evaluate,
    waitFor,
    goto: async (url) => void (await send("Page.navigate", { url })),
    async reload() {
      // 지난 화면의 요소를 새 화면으로 착각하지 않게 표시를 남기고, 사라질 때까지 기다린다.
      await evaluate("window.__beforeReload = true");
      await send("Page.reload");
      await waitFor("!window.__beforeReload && document.readyState === 'complete'", "새로고침");
    },
    async click(element, what) {
      await waitFor(element, what);
      const at = await center(element);
      for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
    },
    async wheel(element, deltaY) {
      await send("Input.dispatchMouseEvent", { type: "mouseWheel", ...(await center(element)), deltaX: 0, deltaY });
    },
    type: async (text) => void (await send("Input.insertText", { text })),
    async enter() {
      await key("keyDown");
      await key("keyUp");
    },
  };
}
