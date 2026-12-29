// check:ui webapps의 Electron 메인. 제품의 창 설정·webview 제한·preload를 그대로 쓴다.
// 업무 앱 세션의 https는 모두 여기서 만든 가짜 페이지가 답하므로 밖으로 나가는 요청이 없다.
import { app, BrowserWindow, session, type WebContents } from "electron";
import path from "node:path";
import { appWebPreferences, guardWebviews } from "../../desktop/webviewGuard";
import { APPS_PARTITION } from "../../shared/webApps";

const dir = process.env.GAON_CHECK_DIR!;
app.setPath("userData", path.join(dir, "userData"));
app.commandLine.appendSwitch("use-mock-keychain");
app.dock?.hide();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, cond: () => unknown, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await Promise.resolve().then(cond).catch(() => false)) return;
    await sleep(50);
  }
  throw new Error(`확인 실패(기다림): ${what}`);
}
function expect(ok: boolean, what: string): void {
  if (!ok) throw new Error(`확인 실패: ${what}`);
  console.log(`✓ ${what}`);
}

const page = (name: string) => `<!doctype html><meta charset="utf-8"><title>${name}</title><body><p>${name} 가짜 페이지</p>`;

async function check(): Promise<void> {
  const apps = session.fromPartition(APPS_PARTITION);
  let failing = true;
  apps.protocol.handle("https", (req) => {
    const host = new URL(req.url).host;
    if (host === "fail.example" && failing) return Response.error();
    return new Response(page(host), { headers: { "content-type": "text/html; charset=utf-8" } });
  });
  const win = new BrowserWindow({ show: false, width: 1300, height: 800, webPreferences: { ...appWebPreferences(path.join(dir, "preload.cjs")), backgroundThrottling: false } });
  guardWebviews({ app, win, session, openExternal: () => {} });
  const guests: WebContents[] = [];
  win.webContents.on("did-attach-webview", (_e, wc) => guests.push(wc));
  const js = <T>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>;
  const click = (selector: string) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const rail = (name: string) => click(`.rail [aria-label="${name}"]`);
  /** React가 알아채게 값을 넣고 폼을 보낸다. */
  const submit = (label: string, value: string) =>
    js(`(() => {
      const input = document.querySelector('.web-apps [aria-label="${label}"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.form.requestSubmit();
    })()`);
  const style = (selector: string) => js<string>(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).visibility`);
  const run = <T>(guest: WebContents, code: string) => guest.executeJavaScript(code, true) as Promise<T>;
  const at = (host: string) => guests.find((g) => !g.isDestroyed() && URL.parse(g.getURL())?.host === host);
  const loaded = async (host: string) => {
    await until(`${host} 화면`, () => at(host) && !at(host)!.isLoading());
    return at(host)!;
  };

  await win.loadURL(process.env.GAON_CHECK_URL!);
  await until("입력창", () => js(`!!document.querySelector('textarea:not([disabled])')`), 20_000);
  expect(guests.length === 0, "앱 화면은 누르기 전에는 만들지 않음");

  await rail("지라");
  await until("주소 묻기", () => js(`!!document.querySelector('.web-apps [aria-label="지라 주소"]')`));
  await submit("지라 주소", "http://jira.example/");
  await until("http 거절", () => js(`document.querySelector('.app-address [role="alert"]')?.textContent.includes('https')`));
  expect(guests.length === 0, "https가 아닌 주소는 열지 않음");
  await submit("지라 주소", "jira.example");
  const jira = await loaded("jira.example");
  expect(jira.session === apps && apps !== session.defaultSession, "업무 앱은 전용 세션에서 열림");
  expect(await run<boolean>(jira, `[typeof require, typeof process, typeof window.gaon].every((t) => t === "undefined")`), "업무 앱 페이지는 Node·앱 다리에 닿지 못함");
  expect((await run<string>(jira, `Notification.requestPermission()`)) === "denied", "업무 앱의 권한 요청은 거절");
  expect(await js<boolean>(`JSON.parse(localStorage.getItem('gaon.webapps')).state.urls.jira === 'https://jira.example/'`), "지라 주소를 기억함");
  await run(jira, `window.__keep = 1; void (location.href = "http://blocked.invalid/")`);
  await sleep(300);
  expect(jira.getURL() === "https://jira.example/" && (await run(jira, "window.__keep")) === 1, "https 밖으로는 이동하지 못함");

  await rail("구글 챗");
  const chat = await loaded("accounts.google.com");
  await run(chat, "window.__keep = 2");
  expect((await style('[data-app="jira"]')) === "hidden" && (await style('[data-app="chat"]')) === "visible", "고른 앱만 보임");
  const kept = async () => (await run(jira, "window.__keep")) === 1 && (await run(chat, "window.__keep")) === 2 && guests.length === 2;
  await rail("지라");
  await click(".chief-link");
  await until("비서", () => js(`!!document.querySelector('.chief')`));
  await until("앱 화면 숨김", async () => (await style(".web-apps")) === "hidden");
  await rail("지라");
  await until("다시 지라", async () => (await style(".web-apps")) === "visible");
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
  await until("설정", () => js(`!document.querySelector('.rail')`));
  await until("설정에서는 숨김", async () => (await style(".web-apps")) === "hidden");
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
  await until("설정에서 돌아옴", async () => (await js(`!!document.querySelector('.rail')`)) && (await style(".web-apps")) === "visible");
  expect(await kept(), "앱·비서·설정을 다녀와도 페이지를 다시 읽지 않음");
  expect(await js<boolean>(`document.querySelector('.main-work').inert`), "넓게 볼 때 아래 화면에는 키보드가 닿지 않음");
  await click('.web-app[data-app="jira"] [aria-label="채팅과 나란히"]');
  await until("나란히", () => js(`(() => {
    const apps = document.querySelector('.web-apps').getBoundingClientRect();
    const box = document.querySelector('textarea:not([disabled])').getBoundingClientRect();
    return !document.querySelector('.main-work').inert && box.width > 0 && box.right <= apps.left;
  })()`));
  expect(await kept(), "채팅과 나란히 놓고 볼 수 있고 페이지는 그대로");
  await click('.web-app[data-app="jira"] [aria-label="앱 화면 닫기"]');
  await until("닫힘", async () => (await style(".web-apps")) === "hidden");
  await rail("지라");
  expect(await kept(), "닫았다 열어도 페이지는 그대로");

  await run(jira, `void window.open("http://blocked.invalid/a"); void window.open("file:///etc/hosts", "x", "width=200,height=200")`);
  await sleep(300);
  expect(BrowserWindow.getAllWindows().length === 1 && guests.length === 2, "https가 아닌 새 창은 만들지 않음");
  await run(jira, `window.__pop = window.open("https://login.example/", "login", "width=400,height=400"); 0`);
  await until("로그인 팝업", () => BrowserWindow.getAllWindows().length === 2);
  const popup = BrowserWindow.getAllWindows().find((w) => w !== win)!;
  await until("팝업 로드", () => popup.webContents.getURL() === "https://login.example/" && !popup.webContents.isLoading());
  const prefs = (popup.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }).getLastWebPreferences();
  expect(popup.webContents.session === apps && prefs.sandbox === true && prefs.nodeIntegration === false && !prefs.preload, "로그인 팝업은 같은 세션·같은 제한의 앱 안 창");
  await run(popup.webContents, `void (location.href = "http://blocked.invalid/")`);
  await sleep(300);
  expect(popup.webContents.getURL() === "https://login.example/", "팝업도 https 밖으로는 이동하지 못함");
  await until("팝업 제목", () => popup.getTitle() === "login.example");
  await run(jira, `window.__pop.close()`);
  await until("팝업 닫힘", () => BrowserWindow.getAllWindows().length === 1);
  await run(jira, `void window.open("https://docs.example/page")`);
  const web = await loaded("docs.example");
  expect(web.session === apps && (await style('[data-app="web"]')) === "visible" && (await run(jira, "window.__keep")) === 1, "그 밖의 https 새 창은 웹 화면에서 열림");

  await submit("주소 (https만)", "https://fail.example/");
  const failure = `document.querySelector('.web-app[data-app="web"] .app-failure')`;
  await until("실패 화면", () => js(`${failure}?.textContent.includes('읽지 못했습니다')`));
  expect(await js<boolean>(`!document.querySelector('.web-app[data-app="jira"] .app-failure')`) && (await run(jira, "window.__keep")) === 1, "읽기에 실패하면 이유를 보이고 다른 앱은 그대로");
  failing = false;
  await js(`${failure}.querySelector('button').click()`);
  await loaded("fail.example");
  await until("실패 화면 사라짐", () => js(`!${failure}`));
  expect(true, "다시 시도로 읽음");

  await rail("지라");
  jira.forcefullyCrashRenderer();
  const dead = `document.querySelector('.web-app[data-app="jira"] .app-failure')`;
  await until("죽은 화면", () => js(`${dead}?.textContent.includes('프로세스')`));
  expect((await run(chat, "window.__keep")) === 2, "한 앱의 프로세스가 죽어도 다른 앱은 그대로");
  await js(`${dead}.querySelector('button').click()`);
  await until("되살아남", async () => !jira.isCrashed() && !jira.isLoading() && (await run(jira, "document.body.textContent.includes('jira.example')")));
  await until("실패 화면 사라짐", () => js(`!${dead}`));
  expect(true, "죽은 페이지를 다시 시도로 되살림");

  const plain = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await plain.loadURL(process.env.GAON_CHECK_URL!);
  const other = <T>(code: string) => plain.webContents.executeJavaScript(code, true) as Promise<T>;
  await until("레일", () => other(`!!document.querySelector('.rail [aria-label="지라"]')`));
  await other(`document.querySelector('.rail [aria-label="지라"]').click()`);
  await until("데스크톱 안내", () => other(`document.querySelector('.web-apps')?.textContent.includes('데스크톱 앱에서만') && !document.querySelector('webview')`));
  expect(true, "데스크톱 앱이 아니면 안내만 보임");
}

setTimeout(() => {
  console.error("확인 실패: 40초 안에 끝나지 않았습니다");
  app.exit(2);
}, 40_000);
void app.whenReady().then(() =>
  check().then(
    () => app.exit(0),
    (e) => {
      console.error(e instanceof Error ? e.message : e);
      app.exit(1);
    },
  ),
);
