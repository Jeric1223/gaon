// 브라우저 칸의 요소 고르기(메인 프로세스). Chrome DevTools 프로토콜의 검사 모드를 써서 페이지가 클릭을 가로채거나 결과를 속이지 못하게 한다.
import { buildElement, type PickReply, type RawPick } from "../shared/inspect";
import { isLocalDevUrl } from "../shared/localUrl";
import { captureElement, type CaptureGuest } from "./capture";
import { COLLECT_SOURCE } from "./inspectPage";
import type { PickFiles } from "./pickFiles";

type Listener = (...args: any[]) => void;
interface Emitter {
  on(event: string, listener: Listener): unknown;
  removeListener(event: string, listener: Listener): unknown;
}
export interface Guest extends Emitter, Partial<Pick<CaptureGuest, "insertCSS" | "removeInsertedCSS">> {
  getType(): string;
  getURL(): string;
  isDestroyed(): boolean;
  hostWebContents: unknown;
  session: unknown;
  debugger: Emitter & {
    isAttached(): boolean;
    attach(version?: string): void;
    detach(): void;
    sendCommand(method: string, params?: object, sessionId?: string): Promise<any>;
  };
}
export interface InspectDeps {
  /** 앱 창의 webContents. 이 창이 보낸 요청만 받는다. */
  host(): unknown;
  /** 브라우저 칸의 세션(partition gaon-local). */
  localSession(): unknown;
  fromId(id: number): Guest | undefined;
  /** 없으면 화면 이미지를 만들지 않는다. */
  fit?(png: Buffer): Buffer | null;
  files?: PickFiles;
}

export const BUSY = "다른 도구(개발자 도구 등)가 이 화면에 연결돼 있어 요소를 고를 수 없습니다. 그 도구를 닫고 다시 눌러 주세요";
const REFUSED = "이 화면은 읽을 수 없습니다. 브라우저 칸의 이 컴퓨터 개발 서버 화면만 고를 수 있습니다";
const FAILED = "요소를 읽지 못했습니다. 다시 골라 주세요";

/** 읽어도 되는 webview면 돌려준다. 팩 위젯(로그인 세션)·앱 창·다른 창의 것·이 컴퓨터 밖의 화면은 거부한다. */
export function checkTarget(deps: InspectDeps, sender: unknown, id: unknown): Guest | undefined {
  if (sender !== deps.host() || typeof id !== "number" || !Number.isInteger(id)) return;
  const guest = deps.fromId(id);
  if (!guest || guest.isDestroyed() || guest.getType() !== "webview") return;
  if (guest.hostWebContents !== sender) return;
  if (guest.session !== deps.localSession()) return;
  if (!isLocalDevUrl(guest.getURL())) return;
  return guest;
}

export function createInspector(deps: InspectDeps) {
  const active = new Map<number, () => void>();
  /** 방금 만든 이미지 파일. 화면이 결과를 못 받고 닫히면 지운다. 화면은 경로가 아니라 webview 번호만 말한다. */
  const written = new Map<number, string>();

  async function pick(sender: unknown, id: unknown, options?: unknown): Promise<PickReply> {
    const guest = checkTarget(deps, sender, id);
    if (!guest) return { ok: false, reason: REFUSED };
    const key = id as number;
    if (active.has(key)) return { ok: false, reason: "이미 고르는 중입니다" };
    written.delete(key);
    const wantsFile = (options as { file?: unknown } | undefined)?.file === true;
    const dbg = guest.debugger;
    // 남이 붙여 둔 연결은 쓰지도 끊지도 않는다.
    if (dbg.isAttached()) return { ok: false, reason: BUSY };
    try {
      dbg.attach("1.3");
    } catch {
      return { ok: false, reason: BUSY };
    }

    let attached = true;
    let stopped: PickReply | undefined;
    let stop!: (reply: PickReply) => void;
    const halted = new Promise<never>((_, reject) => {
      stop = (reply) => {
        if (stopped) return;
        stopped = reply;
        reject(new Error("stopped"));
      };
    });
    halted.catch(() => {});
    let picked!: (node: number) => void;
    const chosen = new Promise<number>((r) => (picked = r));
    const cancel = () => stop({ ok: false, cancelled: true });
    const onMessage: Listener = (_e, method, params) => {
      if (method === "Overlay.inspectNodeRequested") picked(params.backendNodeId);
      else if (method === "Overlay.inspectModeCanceled") cancel();
    };
    const onDetach: Listener = () => {
      attached = false;
      stop({ ok: false, reason: "화면과의 연결이 끊겨 고르기를 멈췄습니다" });
    };
    const onDestroyed: Listener = () => stop({ ok: false, cancelled: true });
    const onNavigate: Listener = (details) => {
      if (details.isMainFrame && !details.isSameDocument) stop({ ok: false, reason: "페이지가 바뀌어 고르기를 멈췄습니다" });
    };
    const onKey: Listener = (e, input) => {
      if (input.type !== "keyDown" || input.key !== "Escape") return;
      e.preventDefault();
      cancel();
    };
    dbg.on("message", onMessage);
    dbg.on("detach", onDetach);
    guest.on("destroyed", onDestroyed);
    guest.on("did-start-navigation", onNavigate);
    guest.on("before-input-event", onKey);
    active.set(key, cancel);

    // 어느 단계에서든 멈춤이 먼저 오면 그만둔다.
    const step = <T>(p: Promise<T>) => Promise.race([p, halted]);
    const send = (method: string, params?: object) => step(dbg.sendCommand(method, params));
    try {
      await send("DOM.enable");
      await send("Overlay.enable");
      await send("DOM.getDocument");
      await send("Overlay.setInspectMode", { mode: "searchForNode", highlightConfig: { showInfo: true, contentColor: { r: 111, g: 168, b: 220, a: 0.5 } } });
      const backendNodeId = await step(chosen);
      await send("Overlay.setInspectMode", { mode: "none", highlightConfig: {} });
      const { frameTree } = await send("Page.getFrameTree");
      const { executionContextId } = await send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "gaon-inspect" });
      const { object } = await send("DOM.resolveNode", { backendNodeId, executionContextId });
      const { result, exceptionDetails } = await send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: COLLECT_SOURCE, returnByValue: true });
      if (exceptionDetails) return { ok: false, reason: FAILED };
      const raw = result.value as RawPick | null;
      if (!raw) return { ok: false, reason: "iframe 안의 요소는 고를 수 없습니다" };
      // 읽는 사이 다른 곳으로 갔으면 버린다.
      if (!checkTarget(deps, sender, id)) return { ok: false, reason: REFUSED };
      const element = buildElement(guest.getURL(), raw);
      if (!deps.fit) return { ok: true, element };
      // 강조 표시가 이미지에 남지 않게 끄고 찍는다.
      await send("Overlay.disable");
      const shot = await captureElement(guest as Guest & CaptureGuest, send, object.objectId, deps.fit);
      // 찍는 사이 취소·이동·닫힘이 있었거나 다른 곳이 됐으면 이미지도 글도 버린다.
      if (stopped) return stopped;
      if (!checkTarget(deps, sender, id)) return { ok: false, reason: REFUSED };
      if ("note" in shot) return { ok: true, element, imageNote: shot.note };
      const image = shot.png.toString("base64");
      if (!wantsFile || !deps.files) return { ok: true, element, image };
      const file = await deps.files.save(shot.png).catch(() => undefined);
      if (!file) return { ok: true, element, image, imageNote: "이미지 파일을 저장하지 못했습니다" };
      if (stopped || !checkTarget(deps, sender, id)) {
        await deps.files.remove(file);
        return stopped ?? { ok: false, reason: REFUSED };
      }
      written.set(key, file);
      return { ok: true, element, image, file };
    } catch {
      // CDP 오류 글에는 페이지의 것이 섞일 수 있어 그대로 내보내지 않는다.
      return stopped ?? { ok: false, reason: FAILED };
    } finally {
      active.delete(key);
      dbg.removeListener("message", onMessage);
      dbg.removeListener("detach", onDetach);
      if (!guest.isDestroyed()) {
        guest.removeListener("destroyed", onDestroyed);
        guest.removeListener("did-start-navigation", onNavigate);
        guest.removeListener("before-input-event", onKey);
        if (attached && dbg.isAttached()) {
          void dbg.sendCommand("Overlay.disable").catch(() => {});
          try {
            dbg.detach();
          } catch {
            // 이미 끊겼다.
          }
        }
      }
    }
  }

  return {
    pick,
    cancel(sender: unknown, id: unknown): void {
      if (sender !== deps.host() || typeof id !== "number") return;
      const running = active.get(id);
      if (running) return running();
      const file = written.get(id);
      written.delete(id);
      if (file) void deps.files?.remove(file);
    },
  };
}

type Ipc = { handle(channel: string, listener: (event: { sender: unknown }, id: unknown, options?: unknown) => unknown): void; on(channel: string, listener: (event: { sender: unknown }, id: unknown) => void): void };

export function registerInspect(ipc: Ipc, deps: InspectDeps): void {
  const inspector = createInspector(deps);
  void deps.files?.sweep().catch(() => {});
  ipc.handle("gaon:inspect:pick", (e, id, options) => inspector.pick(e.sender, id, options));
  ipc.on("gaon:inspect:cancel", (e, id) => inspector.cancel(e.sender, id));
}
