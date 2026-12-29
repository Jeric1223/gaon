// "AI에게 맡기기"(메인 프로세스). 업무 앱 화면에서 사용자가 고른 요소, 드래그해 오른쪽 클릭 메뉴로 넘긴 글만 앱 창에 보낸다.
// 검사 모드는 Chrome DevTools 프로토콜을 써서 페이지가 클릭을 가로채거나 결과를 속이지 못하게 한다.
import { createHash } from "node:crypto";
import { buildHandoff, type HandoffReply, type RawHandoff } from "../shared/handoff";
import { isHttps } from "../shared/webApps";
import { BUSY, type Guest } from "./inspect";
import { DRAFT_SOURCE, PARENT_SOURCE, TEXT_SOURCE } from "./handoffPage";

type Listener = (...args: any[]) => void;

export interface HandoffDeps {
  /** 앱 창의 webContents. 이 창이 보낸 요청만 받고, 결과도 이 창에만 보낸다. */
  host(): unknown;
  /** 업무 앱의 세션(persist:gaon-apps). */
  appsSession(): unknown;
  fromId(id: number): Guest | undefined;
}

const REFUSED = "이 화면은 읽을 수 없습니다. 업무 앱 화면에서만 맡길 수 있습니다";
const FAILED = "요소를 읽지 못했습니다. 다시 고르거나, 글을 드래그한 뒤 오른쪽 클릭 → AI에게 맡기기로 넘겨 주세요";
const DRAFT = "선택이 입력 칸의 글에 걸쳐 있어 가져오지 않았습니다. 입력 칸을 빼고 다시 드래그해 주세요";
const UNSELECTED = "선택한 글을 읽지 못했습니다. 다시 드래그해 주세요";
const MOVED = "페이지가 바뀌어 멈췄습니다";
export const EMPTY = "읽을 글이 없습니다. 글을 드래그한 뒤 오른쪽 클릭 → AI에게 맡기기로 넘겨 주세요";
const HIGHLIGHT = { showInfo: false, contentColor: { r: 111, g: 168, b: 220, a: 0.45 } };

/** 읽어도 되는 webview면 돌려준다. 브라우저 칸·팩 위젯·앱 창·다른 창의 것·https 아닌 화면은 거부한다. */
export function checkApp(deps: HandoffDeps, sender: unknown, id: unknown): Guest | undefined {
  if (sender !== deps.host() || typeof id !== "number" || !Number.isInteger(id)) return;
  const guest = deps.fromId(id);
  if (!guest || guest.isDestroyed() || guest.getType() !== "webview") return;
  if (guest.hostWebContents !== sender) return;
  if (guest.session !== deps.appsSession()) return;
  if (!isHttps(guest.getURL())) return;
  return guest;
}

/** 같은 페이지(채팅방 등)인지 알아보는 값. 질의와 값이 든 해시는 넣지 않고, 주소를 되돌릴 수 없게 줄인다. */
export function pageKey(url: string): string {
  const u = new URL(url);
  const route = u.hash && !u.hash.includes("=") ? u.hash : "";
  return createHash("sha256").update(u.origin + u.pathname + route).digest("hex").slice(0, 32);
}

interface Run {
  cancel(): void;
  widen(): Promise<HandoffReply>;
}

export function createHandoff(deps: HandoffDeps) {
  const active = new Map<number, Run>();

  function pick(sender: unknown, id: unknown): Promise<HandoffReply> {
    const guest = checkApp(deps, sender, id);
    if (!guest) return Promise.resolve({ ok: false, reason: REFUSED });
    const key = id as number;
    active.get(key)?.cancel();
    const dbg = guest.debugger;
    // 남이 붙여 둔 연결은 쓰지도 끊지도 않는다.
    if (dbg.isAttached()) return Promise.resolve({ ok: false, reason: BUSY });
    try {
      dbg.attach("1.3");
    } catch {
      return Promise.resolve({ ok: false, reason: BUSY });
    }

    const startUrl = guest.getURL();
    let attached = true;
    let stopped: HandoffReply | undefined;
    let stop!: (reply: HandoffReply) => void;
    const halted = new Promise<never>((_, reject) => {
      stop = (reply) => {
        if (stopped) return;
        stopped = reply;
        reject(new Error("stopped"));
        release();
      };
    });
    halted.catch(() => {});
    const step = <T>(p: Promise<T>) => Promise.race([p, halted]);
    const send = (method: string, params?: object, session?: string) => step(dbg.sendCommand(method, params, session));
    /** 검사 모드를 켠 CDP 세션. 첫 번째("")는 메인 틀, 나머지는 다른 출처 iframe. */
    const sessions = new Set<string>([""]);
    let picked!: (node: { backendNodeId: number; session: string }) => void;
    const chosen = new Promise<{ backendNodeId: number; session: string }>((r) => (picked = r));
    /** 지금 고른 범위. 넓히기는 누를 때만 바깥을 읽는다. */
    let held: { objectId: string; session: string } | undefined;

    const arm = async (session?: string) => {
      // 다른 출처 iframe은 따로 붙는다. 겹친 iframe도 받도록 그 안에서도 건다.
      await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, session);
      await send("DOM.enable", undefined, session);
      await send("Overlay.enable", undefined, session);
      await send("DOM.getDocument", undefined, session);
      await send("Overlay.setInspectMode", { mode: "searchForNode", highlightConfig: HIGHLIGHT }, session);
    };
    const onMessage: Listener = (_e, method, params, session) => {
      if (method === "Overlay.inspectNodeRequested") picked({ backendNodeId: params.backendNodeId, session: session || "" });
      else if (method === "Overlay.inspectModeCanceled") cancel();
      else if (method === "Target.attachedToTarget" && params.targetInfo.type === "iframe" && !held) {
        sessions.add(params.sessionId);
        // 사라진 틀은 고를 수 없을 뿐이다.
        void arm(params.sessionId).catch(() => {});
      }
    };
    const cancel = () => stop({ ok: false, cancelled: true });
    const onDetach: Listener = () => {
      attached = false;
      stop({ ok: false, reason: "화면과의 연결이 끊겨 고르기를 멈췄습니다" });
    };
    const onNavigate: Listener = (details) => {
      if (details.isMainFrame && (!details.isSameDocument || details.url !== startUrl)) stop({ ok: false, reason: MOVED });
    };
    const onKey: Listener = (e, input) => {
      if (input.type !== "keyDown" || input.key !== "Escape") return;
      e.preventDefault();
      cancel();
    };
    const onGone: Listener = () => stop({ ok: false, cancelled: true });
    const listeners: [string, Listener][] = [["destroyed", onGone], ["render-process-gone", onGone], ["did-start-navigation", onNavigate], ["before-input-event", onKey]];
    dbg.on("message", onMessage);
    dbg.on("detach", onDetach);
    for (const [event, f] of listeners) guest.on(event, f);

    function release() {
      if (active.get(key) === run) active.delete(key);
      dbg.removeListener("message", onMessage);
      dbg.removeListener("detach", onDetach);
      if (guest!.isDestroyed()) return;
      for (const [event, f] of listeners) guest!.removeListener(event, f);
      if (!attached || !dbg.isAttached()) return;
      attached = false;
      try {
        // 끊으면 강조 표시와 검사 모드도 사라진다.
        dbg.detach();
      } catch {
        // 이미 끊겼다.
      }
    }

    /** 고른 범위를 읽는다. 읽는 사이 다른 곳이 됐으면 버린다. */
    const read = async (objectId: string, session: string): Promise<HandoffReply> => {
      const { result, exceptionDetails } = await send("Runtime.callFunctionOn", { objectId, functionDeclaration: TEXT_SOURCE, returnByValue: true }, session || undefined);
      if (exceptionDetails) return { ok: false, reason: FAILED };
      if (stopped) return stopped;
      if (!checkApp(deps, sender, id) || guest.getURL() !== startUrl) return { ok: false, reason: MOVED };
      held = { objectId, session };
      await send("Overlay.highlightNode", { highlightConfig: HIGHLIGHT, objectId }, session || undefined);
      return { ok: true, item: buildHandoff(startUrl, pageKey(startUrl), new Date(), result.value as RawHandoff) };
    };

    const run: Run = {
      cancel,
      widen: async () => {
        if (!held) return { ok: false, reason: FAILED };
        const { objectId, session } = held;
        try {
          const { result } = await send("Runtime.callFunctionOn", { objectId, functionDeclaration: PARENT_SOURCE, returnByValue: false }, session || undefined);
          if (!result.objectId) return { ok: false, reason: "더 넓힐 수 없습니다" };
          return await read(result.objectId, session);
        } catch {
          return stopped ?? { ok: false, reason: FAILED };
        }
      },
    };
    active.set(key, run);

    return (async (): Promise<HandoffReply> => {
      try {
        await arm();
        const { backendNodeId, session } = await step(chosen);
        for (const s of sessions) await send("Overlay.setInspectMode", { mode: "none", highlightConfig: {} }, s || undefined).catch(() => {});
        const on = session || undefined;
        const { frameTree } = await send("Page.getFrameTree", undefined, on);
        const { executionContextId } = await send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "gaon-handoff" }, on);
        const { object } = await send("DOM.resolveNode", { backendNodeId, executionContextId }, on);
        const reply = await read(object.objectId, session);
        if (reply.ok && !reply.item.text) {
          release();
          return { ok: false, reason: EMPTY };
        }
        if (!reply.ok) release();
        return reply;
      } catch {
        // CDP 오류 글에는 페이지의 것이 섞일 수 있어 그대로 내보내지 않는다.
        release();
        return stopped ?? { ok: false, reason: FAILED };
      }
    })();
  }

  const running = (sender: unknown, id: unknown) => (sender === deps.host() && typeof id === "number" ? active.get(id) : undefined);
  return {
    pick,
    widen: (sender: unknown, id: unknown): Promise<HandoffReply> => running(sender, id)?.widen() ?? Promise.resolve({ ok: false, reason: MOVED }),
    cancel: (sender: unknown, id: unknown): void => running(sender, id)?.cancel(),
    /** 오른쪽 클릭 메뉴에서 "AI에게 맡기기"를 누른 드래그 글. 입력 칸의 글은 받지 않는다. */
    selection(id: number, text: string, editable: boolean): HandoffReply | undefined {
      const guest = checkApp(deps, deps.host(), id);
      if (!guest || editable || !text.trim()) return;
      const url = guest.getURL();
      return { ok: true, item: buildHandoff(url, pageKey(url), new Date(), { text: text.trim(), links: [], cut: false, canWiden: false }) };
    },
  };
}

interface Ipc {
  handle(channel: string, listener: (event: { sender: unknown }, id: unknown) => unknown): void;
  on(channel: string, listener: (event: { sender: unknown }, id: unknown) => void): void;
}
export interface RegisterDeps extends HandoffDeps {
  app: { on(event: "web-contents-created", listener: (event: unknown, contents: any) => void): unknown };
  /** 오른쪽 클릭 메뉴를 띄운다. */
  popup(items: { label: string; click(): void }[]): void;
  /** 앱 창에 보낸다. */
  send(channel: string, id: number, reply: HandoffReply): void;
}

export function registerHandoff(ipc: Ipc, deps: RegisterDeps): void {
  const handoff = createHandoff(deps);
  ipc.handle("gaon:handoff:pick", (e, id) => handoff.pick(e.sender, id));
  ipc.handle("gaon:handoff:widen", (e, id) => handoff.widen(e.sender, id));
  ipc.on("gaon:handoff:cancel", (e, id) => handoff.cancel(e.sender, id));
  deps.app.on("web-contents-created", (_e, contents) => {
    contents.on("context-menu", (_event: unknown, params: { selectionText: string; isEditable: boolean; frame: { executeJavaScript(code: string): Promise<unknown> } | null }) => {
      const { selectionText, isEditable, frame } = params;
      if (isEditable || !selectionText.trim() || !checkApp(deps, deps.host(), contents.id)) return;
      // 선택이 남아 있는 지금 묻는다. 모르면 가져오지 않는다.
      const draft = Promise.resolve()
        .then(() => frame?.executeJavaScript(DRAFT_SOURCE))
        .catch(() => undefined);
      deps.popup([
        {
          label: "AI에게 맡기기",
          click: () =>
            void draft.then((found) => {
              const reply: HandoffReply | undefined = found === false ? handoff.selection(contents.id, selectionText, isEditable) : { ok: false, reason: found === true ? DRAFT : UNSELECTED };
              if (reply) deps.send("gaon:handoff:selection", contents.id, reply);
            }),
        },
      ]);
    });
  });
}
