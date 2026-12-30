// check:ui webapps의 Electron 메인. 제품의 창 설정·webview 제한·preload를 그대로 쓴다.
// 업무 앱 세션의 https는 모두 여기서 만든 가짜 페이지가 답하므로 밖으로 나가는 요청이 없다.
import { app, BrowserWindow, ipcMain, session, webContents, type WebContents } from "electron";
import path from "node:path";
import { registerHandoff } from "../../desktop/handoff";
import { zoomPointed } from "../../desktop/zoom";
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

const page = (name: string) => `<!doctype html><meta charset="utf-8"><title>${name}</title><body style="margin:0"><p style="margin:0;height:20px">${name} 가짜 페이지</p>`;
/** 지라 흉내: 메시지·링크, 비밀번호와 쓰던 답장(읽으면 안 됨), 다른 출처 iframe. */
const jiraPage = `${page("jira.example")}
<div id="list" style="padding:0 0 10px;width:380px"><p>바깥 안내 글</p>
<div id="card" style="padding:20px;width:300px"><span id="msg">회의는 3시입니다</span> <a href="https://docs.example/spec?key=CANARY-link">설계 문서</a>
<input type="password" value="CANARY-password" style="display:block"><textarea style="display:block">CANARY-draft</textarea>
<div contenteditable="true">CANARY-reply</div></div></div>
<iframe src="https://frame.example/" style="display:block;border:0;width:300px;height:60px"></iframe>`;
const framePage = `<!doctype html><meta charset="utf-8"><body style="margin:0"><p id="inner" style="margin:0;padding:20px">틀 안의 글</p>`;

async function check(): Promise<void> {
  const apps = session.fromPartition(APPS_PARTITION);
  let failing = true;
  apps.protocol.handle("https", (req) => {
    const host = new URL(req.url).host;
    if (host === "fail.example" && failing) return Response.error();
    return new Response(host === "jira.example" ? jiraPage : host === "frame.example" ? framePage : page(host), { headers: { "content-type": "text/html; charset=utf-8" } });
  });
  const win = new BrowserWindow({ show: false, width: 1300, height: 800, webPreferences: { ...appWebPreferences(path.join(dir, "preload.cjs")), backgroundThrottling: false } });
  const external: string[] = [];
  guardWebviews({ app, win, session, openExternal: (url) => void external.push(url) });
  ipcMain.handle("gaon:bookmarks", () => [
    { id: "Default", name: "업무", items: [{ name: "폴더", children: [{ name: "https 즐겨찾기", url: "https://bookmark.example/" }] }, { name: "http 즐겨찾기", url: "http://plain.example/", icon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" }] },
  ]);
  const menus: { label: string; click(): void }[][] = [];
  registerHandoff(ipcMain, { app, host: () => win.webContents, appsSession: () => apps, fromId: (id) => webContents.fromId(id), popup: (items) => void menus.push(items), send: (channel, id, reply) => void win.webContents.send(channel, id, reply) });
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
  const shownAs = (id: string) => style(`.web-app[data-app="${id}"]`);
  const run = <T>(guest: WebContents, code: string) => guest.executeJavaScript(code, true) as Promise<T>;
  const at = (host: string) => guests.find((g) => !g.isDestroyed() && URL.parse(g.getURL())?.host === host);
  const loaded = async (host: string) => {
    await until(`${host} 화면`, () => at(host) && !at(host)!.isLoading());
    return at(host)!;
  };

  await win.loadURL(process.env.GAON_CHECK_URL!);
  const composerReady = () => until("입력창", () => js(`!!document.querySelector('textarea:not([disabled])')`), 20_000);
  await composerReady();
  // 새 채팅의 기본값이 전체 허용이어도 가져온 글로 여는 채팅에는 넣지 않는지 본다.
  await js(`localStorage.setItem('gaon.chatDefaults', JSON.stringify({ state: { byHarness: { claude: { permissionMode: 'bypassPermissions' } } }, version: 0 }))`);
  win.webContents.reload();
  await sleep(200);
  await composerReady();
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
  await until("앱 화면 숨김", async () => (await shownAs("jira")) === "hidden");
  await rail("지라");
  await until("다시 지라", async () => (await shownAs("jira")) === "visible");
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
  await until("설정", () => js(`!document.querySelector('.rail')`));
  await until("설정에서는 숨김", async () => (await shownAs("jira")) === "hidden");
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
  await until("설정에서 돌아옴", async () => (await js(`!!document.querySelector('.rail')`)) && (await shownAs("jira")) === "visible");
  expect(await kept(), "앱·비서·설정을 다녀와도 페이지를 다시 읽지 않음");

  // 채팅 탭처럼: 칸을 나누고 탭을 끌어 옮긴다.
  const tab = (name: string) => `[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === ${JSON.stringify(name)})`;
  await click('.pane-leaf.on [aria-label="오른쪽으로 나누기"]');
  await until("두 칸", () => js(`document.querySelectorAll('.pane-leaf').length === 2`));
  const fire = (target: string, type: string) =>
    js(`(() => {
      const el = ${target};
      const r = el.getBoundingClientRect();
      window.__drag ??= new DataTransfer();
      el.dispatchEvent(new DragEvent(${JSON.stringify(type)}, { bubbles: true, cancelable: true, dataTransfer: window.__drag, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
    })()`);
  const drop = `document.querySelectorAll('.pane-drop')[1]`;
  await fire(`${tab("구글 챗")}.parentElement`, "dragstart");
  await until("놓을 자리", () => js(`!!${drop}`));
  expect(await js<boolean>(`[...document.querySelectorAll('.web-app')].every((a) => a.style.pointerEvents === 'none')`), "탭을 끄는 동안 앱 화면은 마우스를 지나치게 함");
  await fire(drop, "dragover");
  await until("놓을 곳 표시", () => js(`!!document.querySelector('.pane-drop-hint.center')`));
  await fire(drop, "drop");
  const sideBySide = () => js<boolean>(`(() => {
    const [a, b] = ['jira', 'chat'].map((id) => document.querySelector('.web-app[data-app="' + id + '"]'));
    const [l, r] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
    return a.style.visibility === 'visible' && b.style.visibility === 'visible' && l.width > 0 && r.width > 0 && l.right <= r.left + 1;
  })()`);
  await until("앱 둘을 나란히", sideBySide);
  expect(await kept(), "탭을 끌어 앱 둘을 나란히 놓고, 페이지는 다시 읽지 않음");
  // 초점이 다른 칸의 앱에 남아 있어도 마우스를 올린 앱만 확대한다.
  {
    const center = (id: string) => js<{ x: number; y: number }>(`(() => { const r = document.querySelector('.web-app[data-app="${id}"] webview').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    const zoom = () => zoomPointed("in", win.webContents, (id) => webContents.fromId(id), () => chat);
    win.webContents.sendInputEvent({ type: "mouseMove", ...(await center("jira")) });
    await sleep(200);
    await zoom();
    await until("올린 화면 확대", () => jira.getZoomLevel() === 0.5);
    expect(chat.getZoomLevel() === 0, "초점이 다른 앱에 있어도 마우스를 올린 앱만 확대함");
    jira.setZoomLevel(0);
    win.webContents.sendInputEvent({ type: "mouseMove", x: 5, y: 5 });
    await sleep(200);
    await js(`document.querySelector('.web-app[data-app="chat"] webview').focus()`);
    await zoom();
    await until("초점 화면 확대", () => chat.getZoomLevel() === 0.5);
    expect(jira.getZoomLevel() === 0, "마우스가 앱 밖이면 초점이 있는 화면을 확대함");
    chat.setZoomLevel(0);
  }
  await click('[aria-label="지라 닫기"]');
  await until("탭 닫힘", async () => (await shownAs("jira")) === "hidden" && !(await js(`!!${tab("지라")}`)));
  // 닫은 탭의 화면에 초점이 남았다고 나와도 앱 화면을 확대한다.
  {
    win.webContents.sendInputEvent({ type: "mouseMove", x: 5, y: 5 });
    await sleep(200);
    const before = win.webContents.getZoomLevel();
    await zoomPointed("in", win.webContents, (id) => webContents.fromId(id), () => jira);
    await until("앱 화면 확대", () => win.webContents.getZoomLevel() === before + 0.5);
    expect(true, "닫은 탭의 화면 대신 앱 화면을 확대함");
    win.webContents.setZoomLevel(before);
    jira.setZoomLevel(0);
  }
  await rail("지라");
  await until("다시 열림", async () => (await shownAs("jira")) === "visible");
  expect(await kept(), "탭을 닫았다 열어도 페이지는 그대로");

  const order = () => js<string>(`[...document.querySelectorAll('.rail [draggable="true"]')].map((b) => b.getAttribute('aria-label')).join()`);
  const railButton = (name: string) => `document.querySelector('.rail [aria-label="${name}"]')`;
  await js(`delete window.__drag`);
  await fire(railButton("유튜브 뮤직"), "dragstart");
  await fire(railButton("지라"), "dragover");
  await fire(railButton("지라"), "drop");
  await until("순서 바뀜", async () => (await order()).startsWith("유튜브 뮤직,지라,"));
  expect(await js<boolean>(`JSON.parse(localStorage.getItem('gaon.applist')).state.order[0] === 'music'`), "레일의 앱을 끌어 순서를 바꾸고 기억함");

  // 뒤의 맡기기 확인은 칸 하나에서 시작한다.
  await click('[aria-label="구글 챗 닫기"]');
  await click('[aria-label="지라 닫기"]');
  await until("칸 하나", () => js(`document.querySelectorAll('.pane-leaf').length === 1`));
  await rail("지라");
  await until("지라 탭", async () => (await shownAs("jira")) === "visible");
  expect(await kept(), "칸을 접어도 페이지는 그대로");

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

  const bar = '.web-app[data-app="web"] .bookmarks-bar';
  const item = (name: string) => js(`[...document.querySelectorAll('${bar} .bookmarks-item, .bookmarks-menu .app-row-name')].find((e) => e.textContent === ${JSON.stringify(name)}).click()`);
  await until("즐겨찾기 바", () => js(`!!document.querySelector('${bar} .bookmarks-item')`));
  await until("파비콘", () => js(`document.querySelector('${bar} img')?.naturalWidth > 0`));
  await item("폴더");
  await until("폴더 목록", () => js(`!!document.querySelector('.bookmarks-menu')`));
  await item("https 즐겨찾기");
  await loaded("bookmark.example");
  expect(await js<boolean>(`!document.querySelector('.bookmarks-menu')`), "폴더의 즐겨찾기를 고르면 웹 화면에서 열리고 목록은 닫힘");
  await item("http 즐겨찾기");
  await until("기본 브라우저", () => external.includes("http://plain.example/"));
  expect(!at("plain.example"), "http 즐겨찾기는 기본 브라우저로 열림");

  await rail("지라");
  jira.forcefullyCrashRenderer();
  const dead = `document.querySelector('.web-app[data-app="jira"] .app-failure')`;
  await until("죽은 화면", () => js(`${dead}?.textContent.includes('프로세스')`));
  expect((await run(chat, "window.__keep")) === 2, "한 앱의 프로세스가 죽어도 다른 앱은 그대로");
  await js(`${dead}.querySelector('button').click()`);
  await until("되살아남", async () => !jira.isCrashed() && !jira.isLoading() && (await run(jira, "document.body.textContent.includes('jira.example')")));
  await until("실패 화면 사라짐", () => js(`!${dead}`));
  expect(true, "죽은 페이지를 다시 시도로 되살림");
  // 되살린 페이지는 다른 앱에 갔다 와야 입력을 받는다(탭 전환 전부터 있던 동작).
  await rail("구글 챗");
  await until("구글 챗 탭", async () => (await shownAs("chat")) === "visible");
  await rail("지라");
  await until("지라로", async () => (await shownAs("jira")) === "visible");

  await handoffCheck();
  await menuCheck();

  async function menuCheck(): Promise<void> {
    await run(chat, `void (location.href = "https://chat.google.com/")`);
    await until("챗 주소", () => chat.getURL() === "https://chat.google.com/" && !chat.isLoading());
    expect((await run<string>(chat, `Notification.requestPermission()`)) === "granted", "구글 챗의 알림은 허용");

    const menu = `document.querySelector('.app-menu')`;
    const openMenu = async () => {
      if (!(await js(`!!${menu}`))) await rail("앱 모음");
      await until("앱 모음", () => js(`!!${menu}`));
    };
    const press = (text: string) => js(`[...${menu}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)}).click()`);
    const type = (label: string, value: string) =>
      js(`(() => {
        const input = ${menu}.querySelector('[aria-label="${label}"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);
    await openMenu();
    // 전역 버튼 스타일의 글자색(진한 배경용)이 이름에 남으면 안 보인다.
    expect(await js<boolean>(`getComputedStyle(${menu}.querySelector('.app-row-name')).color === getComputedStyle(${menu}).color`), "앱 모음의 이름은 메뉴의 글자색");
    await press("앱 추가");
    await type("앱 이름", "동담");
    await type("앱 주소", "aws.example");
    await press("저장");
    await until("레일에 추가", () => js(`!!document.querySelector('.rail [aria-label="동담"]')`));
    await click('.app-menu .app-row[data-row^="u-"] .app-row-name');
    await loaded("aws.example");
    await until("모음 닫힘", () => js(`!${menu}`));
    expect(true, "추가한 앱이 레일과 모음에 생기고 열림");

    await openMenu();
    // 색을 정하지 않은 button은 채운 단추의 글자색을 받아 모음의 바탕에 묻힌다.
    const themed = await js<boolean>(`(() => {
      const root = document.documentElement;
      const before = root.dataset.theme;
      const same = ["light", "dark"].every((t) => {
        root.dataset.theme = t;
        const color = getComputedStyle(${menu}).color;
        return [...${menu}.querySelectorAll("button.app-row-name")].every((b) => getComputedStyle(b).color === color);
      });
      root.dataset.theme = before;
      return same;
    })()`);
    expect(themed, "앱 이름은 라이트·다크 모두 모음의 글자색으로 보임");
    await click('.app-menu [aria-label="동담 고정"]');
    await until("레일에서 빠짐", () => js(`!document.querySelector('.rail [aria-label="동담"]')`));
    await click('.app-menu [aria-label="동담 숨기기"]');
    await until("숨김", async () => (await js(`!!${menu}.querySelector('[aria-label="동담 다시 보이기"]')`)) && !(await js(`!!document.querySelector('.web-app[data-app^="u-"]')`)));
    expect(true, "고정을 풀면 레일에서 빠지고, 숨기면 화면도 닫힘");
  }

  async function handoffCheck(): Promise<void> {
    const jiraApp = `.web-app[data-app="jira"]`;
    const button = `${jiraApp} [aria-label="AI에게 맡기기"]`;
    const dialog = `document.querySelector('[role="dialog"].handoff')`;
    const body = `${dialog}?.querySelector('[aria-label="가져온 글"]')?.value`;
    const press = (label: string) => js(`[...${dialog}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)}).click()`);
    const composers = `[...document.querySelectorAll('.composer > textarea')].map((t) => t.value)`;
    const noSend = () => js<boolean>(`!document.querySelector('.msg.user') && !document.querySelector('.goal-card') && !document.querySelector('.composer.bypass')`);
    const box = async (selector: string) => run<{ x: number; y: number }>(jira, `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) }; })()`);
    const clickAt = async (x: number, y: number) => {
      jira.sendInputEvent({ type: "mouseMove", x, y });
      jira.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
      jira.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    };
    const startPick = async () => {
      await rail("지라");
      await until("지라 탭", async () => (await shownAs("jira")) === "visible");
      await until("맡기기 단추", () => js(`!document.querySelector('${button}').disabled`));
      await click(button);
      await until("고르는 중", () => jira.debugger.isAttached());
      await sleep(250);
    };
    const pickCard = async () => {
      await startPick();
      const at = await box("#card");
      await clickAt(at.x + 8, at.y + 8);
      await until("맡기기 상자", () => js(`!!${dialog}`));
    };

    await until("지라", () => !jira.isLoading());
    await pickCard();
    const got = await js<string>(body);
    expect(got.includes("회의는 3시입니다") && got.includes("https://docs.example/spec?key=…") && !got.includes("CANARY") && !got.includes("바깥 안내 글"), "고른 요소의 글·링크만 가져오고 비밀번호·쓰던 답장은 빼며 주소의 값은 가림");
    await press("범위 넓히기");
    await until("넓힘", async () => (await js<string>(body)).includes("바깥 안내 글"));
    expect(!(await js<string>(body)).includes("CANARY"), "범위를 넓혀도 입력한 값은 읽지 않음");
    await press("그냥 묻기");
    await until("일반 채팅에 채움", () => js(`!${dialog} && ${composers}.some((v) => v.includes('지라에서 가져온') && v.includes('<자료>'))`));
    expect((await noSend()) && (await js<boolean>(`!document.querySelector('[aria-label="목표 모드"]')`)), "그냥 묻기: 일반 채팅의 새 채팅 입력창에 채우고 보내지 않음");
    expect((await js<boolean>(`document.querySelector('.main-work').textContent.includes('가져온 글이 있어 기본 권한으로 시작했습니다')`)) && (await kept2()), "전체 허용으로 시작하지 않고 앱 페이지는 그대로");

    await pickCard();
    await press("프로젝트에서 시작");
    await until("프로젝트 채팅에 채움", () => js(`!${dialog} && !!document.querySelector('[aria-label="목표 모드"]') && ${composers}.some((v) => v.includes('회의는 3시입니다'))`));
    expect(await noSend(), "프로젝트에서 시작: 새 채팅 입력창에 채우고 보내지 않음");
    expect(await js<boolean>(`Object.keys(JSON.parse(localStorage.getItem('gaon.webapps')).state.projects).length === 1 && !localStorage.getItem('gaon.webapps').includes('회의는')`), "페이지와 프로젝트의 짝만 기억하고 고른 글은 저장하지 않음");

    await pickCard();
    await press("목표로 맡기기");
    await until("목표 상자", () => js(`!${dialog} && document.querySelector('.goal-start textarea')?.value.includes('회의는 3시입니다')`));
    expect(await noSend(), "목표로 맡기기: 목표 상자를 채워 열고 시작하지 않음");

    await startPick();
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await until("취소", async () => !jira.debugger.isAttached() && !(await js(`!!${dialog}`)));
    await startPick();
    jira.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await until("페이지에서 취소", () => !jira.debugger.isAttached());
    await startPick();
    await click(button);
    await until("단추로 취소", () => !jira.debugger.isAttached());
    await startPick();
    await rail("구글 챗");
    await until("화면을 옮기면 취소", () => !jira.debugger.isAttached());
    expect(!(await js(`!!${dialog}`)), "Esc(앱 창·페이지)·단추·화면 옮기기로 취소");

    await startPick();
    await run(jira, `history.pushState(null, "", "/room/2")`);
    await until("이동 중 멈춤", () => js(`document.querySelector('${jiraApp} [role="status"]')?.textContent.includes('페이지가 바뀌어')`));
    expect(!jira.debugger.isAttached() && !(await js(`!!${dialog}`)), "고르는 중 페이지가 바뀌면 멈추고 버림");
    await run(jira, `history.back()`);
    await until("원래 주소", () => jira.getURL() === "https://jira.example/");

    await startPick();
    const frame = await box("iframe");
    // sendInputEvent는 다른 출처 iframe에 닿지 않아 CDP로 누른다.
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await jira.debugger.sendCommand("Input.dispatchMouseEvent", { type, x: frame.x + 30, y: frame.y + 28, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
    await until("iframe 맡기기", () => js(`!!${dialog}`));
    expect((await js<string>(body)).includes("틀 안의 글"), "다른 출처 iframe 안의 요소도 고름");
    await press("취소");
    await until("상자 닫힘", async () => !(await js(`!!${dialog}`)) && !jira.debugger.isAttached());

    await run(jira, `(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector("#msg")); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    const msg = await box("#msg");
    jira.sendInputEvent({ type: "mouseDown", x: msg.x + 10, y: msg.y + 8, button: "right", clickCount: 1 });
    jira.sendInputEvent({ type: "mouseUp", x: msg.x + 10, y: msg.y + 8, button: "right", clickCount: 1 });
    await until("오른쪽 클릭 메뉴", () => menus.length > 0);
    expect(menus.at(-1)![0]!.label === "AI에게 맡기기" && !(await js(`!!${dialog}`)), "드래그한 글은 메뉴를 누르기 전에는 가져오지 않음");
    menus.at(-1)![0]!.click();
    await until("드래그 글 상자", () => js(`${body} === '회의는 3시입니다'`));
    await press("프로젝트에서 시작");
    await until("드래그 글 채움", () => js(`!${dialog} && ${composers}.some((v) => v.includes('\\n회의는 3시입니다\\n'))`));
    expect(await noSend(), "드래그한 글도 같은 상자로 맡기고 보내지 않음");

    /** 그 페이지에서 selector 안을 모두 선택하고 오른쪽 클릭 → AI에게 맡기기를 누른다. */
    const dragAsk = async (guest: WebContents, selector: string, clickOn: string) => {
      const at = await run<{ x: number; y: number }>(guest, `(() => {
        const r = document.createRange(); r.selectNodeContents(document.querySelector(${JSON.stringify(selector)}));
        getSelection().removeAllRanges(); getSelection().addRange(r);
        const b = document.querySelector(${JSON.stringify(clickOn)}).getBoundingClientRect();
        return { x: Math.round(b.left) + 10, y: Math.round(b.top) + 8 };
      })()`);
      const count = menus.length;
      guest.sendInputEvent({ type: "mouseDown", ...at, button: "right", clickCount: 1 });
      guest.sendInputEvent({ type: "mouseUp", ...at, button: "right", clickCount: 1 });
      await until("오른쪽 클릭 메뉴", () => menus.length > count);
      menus.at(-1)![0]!.click();
    };

    // 선택이 쓰던 답장(contenteditable)에 걸치면 가져오지 않고, 빈 입력 칸이면 가져온다.
    await rail("지라");
    await dragAsk(jira, "#list", "#msg");
    await until("입력 칸에 걸친 선택", () => js(`document.querySelector('${jiraApp} [role="status"]')?.textContent.includes('입력 칸')`));
    expect(!(await js(`!!${dialog}`)), "드래그가 쓰던 답장에 걸치면 가져오지 않고 이유를 알림");
    await run(jira, `document.querySelector("#card [contenteditable]").textContent = ""`);
    await dragAsk(jira, "#list", "#msg");
    await until("빈 입력 칸에 걸친 선택", () => js(`!!${dialog}`));
    const wide = await js<string>(body);
    expect(wide.includes("회의는 3시입니다") && !wide.includes("CANARY-password") && !wide.includes("CANARY-draft"), "빈 입력 칸에 걸친 선택은 가져오고 비밀번호·textarea 값은 빠짐");
    await press("취소");

    await until("상자 닫힘", async () => !(await js(`!!${dialog}`)));
    await run(jira, `(() => { const host = document.createElement("div"); host.id = "shadow"; document.querySelector("#card").append(host); host.attachShadow({ mode: "open" }).innerHTML = '<div contenteditable="true">CANARY-shadow</div>'; })()`);
    await dragAsk(jira, "#list", "#msg");
    await until("shadow 안의 입력 칸에 걸친 선택", () => js(`document.querySelector('${jiraApp} [role="status"]')?.textContent.includes('입력 칸')`));
    expect(!(await js(`!!${dialog}`)), "shadow DOM 안의 쓰던 답장에 걸쳐도 가져오지 않음");
    await run(jira, `document.querySelector("#shadow").remove()`);

    // 다른 출처 iframe 안에서 드래그한 글. sendInputEvent가 닿지 않아 그 틀의 CDP 세션으로 오른쪽 클릭한다.
    const inner = jira.mainFrame.framesInSubtree.find((f) => f.url === "https://frame.example/")!;
    await inner.executeJavaScript(`(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector("#inner")); getSelection().removeAllRanges(); getSelection().addRange(r); })()`, true);
    await run(jira, `getSelection().removeAllRanges()`);
    const count = menus.length;
    let frameSession = "";
    const attached = (_e: unknown, method: string, params: { sessionId: string; targetInfo: { type: string } }) => {
      if (method === "Target.attachedToTarget" && params.targetInfo.type === "iframe") frameSession = params.sessionId;
    };
    jira.debugger.attach("1.3");
    jira.debugger.on("message", attached);
    await jira.debugger.sendCommand("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await until("iframe 세션", () => frameSession);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await jira.debugger.sendCommand("Input.dispatchMouseEvent", { type, x: 30, y: 28, button: type === "mouseMoved" ? "none" : "right", clickCount: 1 }, frameSession);
    await until("iframe 오른쪽 클릭 메뉴", () => menus.length > count);
    jira.debugger.removeListener("message", attached);
    jira.debugger.detach();
    menus.at(-1)![0]!.click();
    await until("iframe 드래그 글 상자", () => js(`${body} === '틀 안의 글'`));
    expect(true, "다른 출처 iframe 안에서 드래그한 글도 맡김");
    await press("취소");

    // 드래그한 글도 나머지 두 갈래로 채워진다.
    const dragged = `'\\n회의는 3시입니다\\n'`;
    for (const [label, filled] of [
      ["그냥 묻기", `!document.querySelector('[aria-label="목표 모드"]') && ${composers}.some((v) => v.includes(${dragged}))`],
      ["목표로 맡기기", `!!document.querySelector('.goal-start textarea')?.value.includes(${dragged})`],
    ] as const) {
      await until("상자 닫힘", async () => !(await js(`!!${dialog}`)));
      await until("지라 탭", async () => (await shownAs("jira")) === "visible");
      await dragAsk(jira, "#msg", "#msg");
      await until("드래그 글 상자", () => js(`${body} === '회의는 3시입니다'`));
      await press(label);
      await until(`드래그 글 ${label}`, () => js(`!${dialog} && ${filled}`));
      expect(await noSend(), `드래그한 글: ${label}로 채우고 보내지 않음`);
    }
  }
  async function kept2(): Promise<boolean> {
    return (await run(chat, "window.__keep")) === 2;
  }

  const plain = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await plain.loadURL(process.env.GAON_CHECK_URL!);
  const other = <T>(code: string) => plain.webContents.executeJavaScript(code, true) as Promise<T>;
  await until("레일", () => other(`!!document.querySelector('.rail [aria-label="지라"]')`));
  await other(`document.querySelector('.rail [aria-label="지라"]').click()`);
  await until("데스크톱 안내", () => other(`document.querySelector('.web-apps')?.textContent.includes('데스크톱 앱에서만') && !document.querySelector('webview')`));
  expect(true, "데스크톱 앱이 아니면 안내만 보임");
}

setTimeout(() => {
  console.error("확인 실패: 45초 안에 끝나지 않았습니다");
  app.exit(2);
}, 45_000);
void app.whenReady().then(() =>
  check().then(
    () => app.exit(0),
    (e) => {
      console.error(e instanceof Error ? e.message : e);
      app.exit(1);
    },
  ),
);
