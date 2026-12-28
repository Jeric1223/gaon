// 고르기에 화면 이미지가 더해질 때: 도중의 취소·이동·닫힘 뒤에 debugger·리스너·임시 파일이 남지 않는지.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInspector, type Guest } from "./inspect";
import { createPickFiles } from "./pickFiles";

let dir: string;
beforeEach(async () => (dir = path.join(await realpath(await mkdtemp(path.join(tmpdir(), "pickimg-"))), "inspect")));
afterEach(() => rm(path.dirname(dir), { recursive: true, force: true }));

const host = {};
const session = {};
function setup(during: (g: { guest: EventEmitter; move(url: string): void; destroy(): void; cancel(): void }, method: string) => void = () => {}, afterSave: (control: { cancel(): void }) => void = () => {}) {
  let attached = false;
  let url = "http://localhost:3000/";
  let destroyed = false;
  let measured = 0;
  const css: string[] = [];
  const events = new EventEmitter();
  const guest = Object.assign(new EventEmitter(), {
    getType: () => "webview",
    getURL: () => url,
    isDestroyed: () => destroyed,
    hostWebContents: host,
    session,
    insertCSS: async () => (css.push("on"), "k"),
    removeInsertedCSS: async () => void css.push("off"),
    debugger: Object.assign(events, {
      isAttached: () => attached,
      attach: () => void (attached = true),
      detach: () => void (attached = false),
      sendCommand: async (method: string) => {
        during(control, method === "Runtime.callFunctionOn" && measured++ === 0 ? "collect" : method);
        if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "f" } } };
        if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
        if (method === "DOM.resolveNode") return (measured = 0), { object: { objectId: "o" } };
        if (method === "Page.captureScreenshot") return { data: Buffer.from("png").toString("base64") };
        if (method === "DOM.getDocument") return { root: { nodeName: "#document" } };
        if (method !== "Runtime.callFunctionOn") return {};
        return { result: { value: measured === 1 ? { selector: "#a", tree: { tag: "div", attrs: [], children: [] }, styles: [], cut: false } : { x: 0, y: 0, width: 1, height: 1, text: "", exposed: false } } };
      },
    }),
  }) as unknown as Guest & EventEmitter;
  // 파일을 다 쓴 직후에 끼어들 수 있게 감싼다.
  const saving = (files: ReturnType<typeof createPickFiles>) => ({ ...files, save: async (png: Buffer) => {
    const file = await files.save(png);
    afterSave(control);
    return file;
  } });
  const inspector = createInspector({ host: () => host, localSession: () => session, fromId: () => guest, fit: (b) => b, files: saving(createPickFiles(dir)) });
  const control = { guest: guest as EventEmitter, move: (to: string) => void (url = to), destroy: () => ((destroyed = true), void guest.emit("destroyed")), cancel: () => inspector.cancel(host, 2) };
  const pick = async (options?: unknown) => {
    const done = inspector.pick(host, 2, options);
    await new Promise((r) => setTimeout(r, 0));
    events.emit("message", {}, "Overlay.inspectNodeRequested", { backendNodeId: 1 });
    return done;
  };
  const left = async () => ({
    attached,
    listeners: ["destroyed", "did-start-navigation", "before-input-event"].reduce((n, e) => n + guest.listenerCount(e), 0),
    files: await readdir(dir).catch(() => []),
    hidden: css.filter((c) => c === "on").length - css.filter((c) => c === "off").length,
  });
  return { inspector, pick, left };
}
const clean = { attached: false, listeners: 0, files: [] as string[], hidden: 0 };

test("채팅에는 이미지만, 터미널에는 파일 경로도 준다. 화면이 보낸 경로는 쓰지 않는다", async () => {
  const s = setup();
  expect(await s.pick({ file: false })).toMatchObject({ ok: true, image: Buffer.from("png").toString("base64") });
  expect(await s.left()).toEqual(clean);
  const reply = await s.pick({ file: true, path: "/tmp/evil.png" });
  // bun의 toMatchObject는 비대칭 matcher를 받은 객체에 덮어쓴다. 아래에서 파일 이름을 다시 쓰므로 복사본을 넘긴다.
  expect({ ...(reply as object) }).toMatchObject({ ok: true, file: expect.stringMatching(new RegExp(`^${dir}/pick-[0-9a-f]{32}\\.png$`)) });
  expect(await s.left()).toEqual({ ...clean, files: [path.basename((reply as { file: string }).file)] });
});

test("결과를 받지 못하고 닫히면 만든 파일을 지운다. 다른 창의 요청으로는 지우지 않는다", async () => {
  const s = setup();
  await s.pick({ file: true });
  s.inspector.cancel({}, 2);
  expect((await s.left()).files).toHaveLength(1);
  s.inspector.cancel(host, 2);
  await new Promise((r) => setTimeout(r, 20));
  expect(await s.left()).toEqual(clean);
});

test.each<[string, (c: { guest: EventEmitter; move(url: string): void; destroy(): void; cancel(): void }) => void]>([
  ["취소하면", (c) => c.cancel()],
  ["이동하면", (c) => void c.guest.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false })],
  ["탭이 닫히면", (c) => c.destroy()],
  ["이 컴퓨터 밖이 되면", (c) => c.move("https://example.com/")],
])("찍는 중에 %s 아무것도 내보내지 않고 남는 것이 없다", async (name, act) => {
  const s = setup((c, method) => method === "Page.captureScreenshot" && act(c));
  const reply = await s.pick({ file: true });
  expect([reply.ok, "element" in reply, "image" in reply]).toEqual([false, false, false]);
  const left = await s.left();
  // 닫힌 webview의 연결·스타일·리스너는 webview와 함께 없어진다.
  if (name === "탭이 닫히면") expect(left.files).toEqual([]);
  else expect(left).toEqual(clean);
});

test("파일이 필요 없는 채팅에서도 찍는 중에 취소하면 아무것도 내보내지 않는다", async () => {
  const s = setup((c, method) => method === "Page.captureScreenshot" && c.cancel());
  expect(await s.pick({ file: false })).toEqual({ ok: false, cancelled: true });
  expect(await s.left()).toEqual(clean);
});

test("파일을 저장하는 사이 취소하면 그 파일을 지운다", async () => {
  const s = setup(undefined, (c) => c.cancel());
  expect(await s.pick({ file: true })).toEqual({ ok: false, cancelled: true });
  expect(await s.left()).toEqual(clean);
});
