// check:ui panezoom의 Electron 메인. 제품의 preload·메뉴·확대 코드를 그대로 쓰고 숨긴 창에서 가짜 서버만 연다.
import { app, BrowserWindow, Menu, webContents } from "electron";
import path from "node:path";
import { menuTemplate } from "../../desktop/menu";
import { applyZoom, interceptZoomKeys, type ZoomDir } from "../../desktop/zoom";

const dir = process.env.GAON_CHECK_DIR!;
app.setPath("userData", path.join(dir, "userData"));
app.commandLine.appendSwitch("use-mock-keychain");
app.dock?.hide();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function expect(ok: boolean, what: string) {
  if (!ok) throw new Error(`확인 실패: ${what}`);
  console.log(`✓ Electron: ${what}`);
}

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ width: 1200, height: 800, show: false, webPreferences: { preload: path.join(dir, "preload.cjs") } });
    const wc = win.webContents;
    let calls = 0;
    const zoom = (d: ZoomDir) => (calls++, applyZoom(d, wc, webContents.getFocusedWebContents()));
    interceptZoomKeys(wc, zoom);
    Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(() => {}, zoom)));
    await win.loadURL(process.env.GAON_CHECK_URL!);
    wc.focus();

    const js = <T>(code: string) => wc.executeJavaScript(code, true) as Promise<T>;
    const waitFor = async (code: string, what: string) => {
      for (let i = 0; i < 100; i++) {
        if (await js<boolean>(`!!(${code})`)) return;
        await sleep(100);
      }
      throw new Error(`기다리다 끝남: ${what}`);
    };
    const press = async (keyCode: string, modifiers: ("meta" | "alt" | "shift")[] = ["meta"]) => {
      for (const type of ["keyDown", "keyUp"] as const) wc.sendInputEvent({ type, keyCode, modifiers });
      await sleep(400);
    };
    const click = async (label: string) => {
      const view = Menu.getApplicationMenu()!.items.find((i) => i.label === "View")!;
      view.submenu!.items.find((i) => i.label === label)!.click(undefined, win, wc);
      await sleep(400);
    };
    const chat = () => js<string>(`document.querySelector('.messages').style.zoom || "1"`);
    const term = () => js<string>(`document.querySelector('.term-wrap')?.dataset.zoomSize ?? "기본"`);
    const app_ = () => wc.getZoomLevel();
    /** ⌘+(⇧⌘=)·⌘-·⌘0을 차례로 눌러, 한 번에 한 번만 불리고 want의 값만 바뀌는지 본다. */
    const keys = async (where: string, read: () => Promise<string>, want: [string, string, string]) => {
      const steps = [["⌘+", "=", ["meta", "shift"]], ["⌘-", "-", ["meta"]], ["⌘0", "0", ["meta"]]] as const;
      for (const [i, [name, keyCode, modifiers]] of steps.entries()) {
        if (i === 2) await press("=");
        const before = calls;
        await press(keyCode, [...modifiers]);
        const got = await read();
        expect(got === want[i] && calls === before + 1, `${where}에서 ${name}는 한 번만 (${got}, 앱 ${app_()})`);
      }
    };

    await waitFor(`document.querySelector('.composer textarea:not(:disabled)')`, "입력창");
    await js(`document.querySelector('.composer textarea').focus()`);
    await press("=");
    expect((await chat()) === "1.1" && app_() === 0 && calls === 1, "입력창에서 ⌘=는 채팅만 한 번 바꿈");
    await click("확대");
    expect((await chat()) === "1.2" && app_() === 0, "메뉴 확대도 채팅만 한 단계");
    await press("0");
    expect((await chat()) === "1" && app_() === 0, "⌘0은 채팅만 기본으로");

    await keys("채팅", async () => `${await chat()}|${app_()}`, ["1.1|0", "1|0", "1|0"]);
    await press("T", ["meta", "alt"]);
    await waitFor(`document.activeElement?.closest('[data-zoom-term]')`, "터미널 초점");
    await press("=");
    expect((await term()) === "13" && app_() === 0, "터미널에서 ⌘=는 그 터미널만 1px");
    await click("축소");
    expect((await term()) === "기본" && app_() === 0, "메뉴 축소도 터미널만 한 단계");

    await keys("터미널", async () => `${await term()}|${app_()}`, ["13|0", "기본|0", "기본|0"]);

    await js(`document.activeElement.blur()`);
    await press("=");
    expect(app_() === 0.5 && (await term()) === "기본", "그 밖에서 ⌘=는 앱 전체만 한 단계");
    await click("확대");
    expect(app_() === 1, "메뉴 확대는 앱 전체 한 단계");
    await click("실제 크기");
    expect(app_() === 0, "메뉴 실제 크기");
    await keys("그 밖", async () => `${app_()}|${await term()}`, ["0.5|기본", "0|기본", "0|기본"]);
    app.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    app.exit(1);
  }
});
