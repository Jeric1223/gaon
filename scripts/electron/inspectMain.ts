// check:ui inspect의 Electron 메인. 제품의 preload와 고르기 코드(registerInspect)를 그대로 쓴다. 가짜 서버와 임시 페이지만 연다.
import { app, BrowserWindow, ipcMain, session, webContents, type WebContents } from "electron";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { BUSY, registerInspect } from "../../desktop/inspect";
import { denyAllPermissions, LOCAL_PARTITION } from "../../desktop/navigation";

const dir = process.env.GAON_CHECK_DIR!;
app.setPath("userData", path.join(dir, "userData"));
app.commandLine.appendSwitch("use-mock-keychain");
app.dock?.hide();

const page = (port: number) => `<!doctype html><meta charset="utf-8"><body style="margin:0;height:600px">
<div id="wrap" data-token="CANARY-data" style="padding:40px;width:300px;color:rgb(255,0,0)">
<p>보이는 글</p>
<a href="http://user:CANARY-userinfo@127.0.0.1:${port}/x?k=CANARY-query#CANARY-hash">링크</a>
<input type="password" value="CANARY-password-attr">
<input type="password" id="typed">
<script>window.inline = "CANARY-script";</script>
</div>
<script>
document.getElementById("typed").value = "CANARY-password-typed";
document.cookie = "js=CANARY-cookie";
localStorage.setItem("k", "CANARY-local");
sessionStorage.setItem("k", "CANARY-session");
Element.prototype.getAttribute = () => "CANARY-spoof";
addEventListener("click", () => (document.title = "clicked"), true);
</script>`;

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

async function check(): Promise<void> {
  const server = createServer((_q, res) => {
    const port = (server.address() as AddressInfo).port;
    res.writeHead(200, { "content-type": "text/html", "set-cookie": "server=CANARY-httponly; HttpOnly" }).end(page(port));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const secretUrl = `${site}?token=CANARY-pagequery#CANARY-pagehash`;

  const win = new BrowserWindow({ show: false, width: 1300, height: 800, webPreferences: { preload: path.join(dir, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true, backgroundThrottling: false } });
  denyAllPermissions(session.fromPartition(LOCAL_PARTITION));
  registerInspect(ipcMain, { host: () => win.webContents, localSession: () => session.fromPartition(LOCAL_PARTITION), fromId: (id) => webContents.fromId(id) });
  const guests: WebContents[] = [];
  win.webContents.on("did-attach-webview", (_e, wc) => guests.push(wc));
  const js = <T>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>;

  await win.loadURL(process.env.GAON_CHECK_URL!);
  const composers = `[...document.querySelectorAll('textarea')]`;
  await until("입력창", () => js(`${composers}.some((t) => !t.disabled)`), 20_000);
  // 채팅을 하나 더 만들고(⌘T), 브라우저 칸·채팅 1·채팅 2가 함께 보이게 배치한다.
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', metaKey: true, bubbles: true }))`);
  await until("채팅 둘", () => js(`document.querySelectorAll('[role="tab"]').length >= 2`));
  await js(`(() => {
    const saved = JSON.parse(localStorage.getItem('gaon.panes'));
    const [id, layout] = Object.entries(saved.state.layouts)[0];
    const chats = Object.values(layout.panes).flatMap((p) => p.tabs).filter((t) => t.kind === 'chat');
    const leaf = (id) => ({ type: 'leaf', id });
    const split = (id, first, second) => ({ type: 'split', id, direction: 'vertical', ratio: 0.4, first, second });
    saved.state.layouts[id] = { focused: 'p2', root: split('s1', leaf('p1'), split('s2', leaf('p2'), leaf('p3'))),
      panes: { p1: { tabs: [{ kind: 'web', url: ${JSON.stringify(secretUrl)} }], active: 0 }, p2: { tabs: [chats[0]], active: 0 }, p3: { tabs: [chats[1]], active: 0 } } };
    localStorage.setItem('gaon.panes', JSON.stringify(saved));
  })()`);
  guests.length = 0;
  win.webContents.reload();
  const button = `document.querySelector('[aria-label="요소 고르기"]')`;
  await until("브라우저 칸", () => guests.length > 0 && js(`${button} && !${button}.disabled && ${composers}.length === 2 && ${composers}.every((t) => !t.disabled)`), 20_000);
  const guest = guests[0]!;
  const values = () => js<string[]>(`${composers}.map((t) => t.value)`);
  const note = () => js<string>(`document.querySelector('.web-pane [role="status"]')?.textContent ?? ''`);
  const pressed = () => js<boolean>(`${button}.getAttribute('aria-pressed') === 'true'`);
  const startPick = async () => {
    await js(`${button}.click()`);
    await until("검사 모드", async () => guest.debugger.isAttached() && (await pressed()));
    // 검사 모드가 켜지기 전의 누름은 페이지가 받는다.
    await sleep(300);
  };
  const clickInPage = (x: number, y: number) => {
    for (const type of ["mouseMove", "mouseDown", "mouseUp"] as const) guest.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
  };
  const ended = (what: string) => until(what, async () => !guest.debugger.isAttached() && !(await pressed()));

  expect(await guest.executeJavaScript(`[document.cookie, localStorage.k, sessionStorage.k, document.getElementById('typed').value].every((v) => v.includes('CANARY'))`), "표식이 페이지에 실제로 있음");

  // 마지막에 만든 채팅(2)이 활성이다. 고른 것은 그 채팅에만 들어가야 한다.
  await startPick();
  clickInPage(10, 10);
  await until("입력창에 채움", async () => (await values()).some((v) => v.includes("선택자")));
  await ended("고른 뒤");
  const [first, second] = await values();
  const text = second!;
  expect(first === "" && text.includes("선택자: #wrap"), "실제 webview에서 고른 요소가 대상 채팅의 입력창에만 채워짐");
  expect(text.includes("보이는 글") && text.includes('type="password"') && text.includes("color: rgb(255, 0, 0)") && text.includes(`주소: ${site}?token=…#…`) && text.includes("<자료>"), "선택자·HTML·스타일·주소가 자료 구역에 담김");
  expect(!`${first}${text}`.includes("CANARY"), "비밀번호·쿠키·저장소·인라인 스크립트·data-*·쿼리·해시·계정의 표식이 하나도 없음");
  // 안내 문장에도 태그 이름이 있으므로, 구역을 여닫는 줄과 페이지의 것이 그 안에 있는지를 따로 본다.
  const open = text.indexOf("\n<자료>\n");
  expect(open > 0 && text.endsWith("\n</자료>") && text.slice(open).includes("선택자: #wrap") && !text.slice(0, open).includes("#wrap"), "페이지에서 온 것은 자료 구역 안에만 있음");
  expect((await guest.executeJavaScript("document.title")) !== "clicked", "고르는 누름은 페이지에 가지 않음");
  await sleep(300);
  expect(!(await js<boolean>(`!!document.querySelector('.msg.user')`)), "자동으로 보내지 않음");
  expect((await note()).includes("넣었습니다"), "넣었다고 알림");

  await startPick();
  await js(`${button}.click()`);
  await ended("버튼으로 취소");
  expect(true, "버튼으로 취소하면 debugger가 떨어짐");
  await startPick();
  guest.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  await ended("Esc");
  expect(true, "webview 안의 Esc로 취소하면 debugger가 떨어짐");
  await startPick();
  await guest.loadURL(`${site}other`);
  await ended("이동");
  expect((await note()).includes("페이지가 바뀌어"), "고르는 중 이동하면 멈추고 debugger가 떨어짐");

  guest.debugger.attach("1.3");
  await js(`${button}.click()`);
  await until("거절 안내", async () => (await note()) === BUSY);
  expect(guest.debugger.isAttached(), "다른 연결이 있으면 이유를 보이고 그 연결은 그대로 둠");
  guest.debugger.detach();

  await startPick();
  await guest.loadURL("data:text/html,<p>out</p>");
  await ended("밖으로 이동");
  await js(`${button}.click()`);
  await until("밖의 화면 거부", async () => (await note()).includes("읽을 수 없습니다"));
  expect(!guest.debugger.isAttached(), "고르는 중 이 컴퓨터 밖의 화면으로 가면 멈추고, 그 화면은 읽지 않음");

  // 팩 위젯처럼 다른 partition의 webview를 하나 붙인다.
  await js(`(() => { const v = document.createElement('webview'); v.setAttribute('partition', 'persist:gaon-browser'); v.style.cssText = 'width:200px;height:100px'; v.src = ${JSON.stringify(site)}; document.body.append(v); })()`);
  await until("위젯 webview", () => guests.length === 2 && !guests[1]!.isLoading() && guests[1]!.getURL() === site);
  for (const [id, what] of [[guests[1]!.id, "위젯 webview"], [win.webContents.id, "앱 창 자신"], [999_999, "없는 id"]] as const) {
    const reply = await js<{ ok: boolean }>(`window.gaon.inspectPick(${id})`);
    expect(!reply.ok && !webContents.fromId(id)?.debugger.isAttached(), `${what}은(는) 읽기를 거부함`);
  }

  // 고르는 중에 브라우저 칸 탭을 닫는다. 다시 열어야 하므로 마지막에 한다.
  await guest.loadURL(site);
  await until("다시 고를 수 있음", () => js(`!${button}.disabled && !${button}.matches('[aria-pressed="true"]')`));
  let crashed = "";
  process.on("uncaughtException", (e) => (crashed = String(e)));
  await startPick();
  await js(`[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === ${JSON.stringify(`${new URL(site).host} 닫기`)}).click()`);
  await until("webview 닫힘", () => guest.isDestroyed());
  await sleep(300);
  expect(!crashed, "고르는 중 탭을 닫아도 오류 없이 끝남");
  server.close();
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
