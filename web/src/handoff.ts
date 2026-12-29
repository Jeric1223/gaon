// "AI에게 맡기기": 고른 것을 상자에 담았다가, 사용자가 고른 갈래의 새 채팅에 채운다. 보내거나 시작하지 않는다.
import { create } from "zustand";
import type { Handoff, HandoffReply } from "../../shared/handoff";
import { useStore, chatKey, type State } from "./store";
import { wrapUntrusted } from "./untrusted";
import { usePanes } from "./panes/store";
import { useWebApps, type AppId } from "./webApps";

export interface HandoffBox {
  appId: AppId;
  appName: string;
  /** 고른 webview의 webContents id. */
  guestId: number;
  item: Handoff;
  /** 가져온 글. 사용자가 고치거나 지울 수 있다. */
  body: string;
  edited: boolean;
  /** 하고 싶은 말. 자료 구역 밖에 둔다. */
  note: string;
}

export type Target = { mode: "ask" } | { mode: "project" | "goal"; workspaceId: string };

export const bodyOf = (item: Handoff) => (item.links.length ? `${item.text}\n\n링크:\n${item.links.map((l) => `- ${l}`).join("\n")}` : item.text);

/** 페이지에서 온 것(주소·시각·글·링크)은 모두 자료 안, 사용자가 적은 말은 밖. */
export function composeHandoff(box: Pick<HandoffBox, "appName" | "item" | "body" | "note">): string {
  const ask = [box.note.trim(), `${box.appName}에서 가져온 내용입니다.`].filter(Boolean).join("\n\n");
  return wrapUntrusted(ask, [`주소: ${box.item.url}`, `고른 시각: ${box.item.at}`, "", box.body].join("\n"));
}

export const projectKey = (box: Pick<HandoffBox, "appId" | "item">) => `${box.appId}:${box.item.pageKey}`;

/** 같은 페이지에서 전에 고른 프로젝트를 먼저, 없으면 지금 보는 워크스페이스. 일반 채팅은 넣지 않는다. */
export function projectChoices(s: Pick<State, "workspaces" | "activeWorkspace">, remembered: string | undefined) {
  const list = s.workspaces.filter((w) => !w.chat);
  const first = list.find((w) => w.dir === remembered) ?? list.find((w) => w.id === s.activeWorkspace);
  return first ? [first, ...list.filter((w) => w !== first)] : list;
}

interface HandoffState {
  box: HandoffBox | null;
  busy: boolean;
  error: string;
  open(appId: AppId, appName: string, guestId: number, item: Handoff): void;
  edit(patch: Partial<Pick<HandoffBox, "body" | "note">>): void;
  widen(): Promise<void>;
  close(): void;
  deliver(target: Target): Promise<void>;
}

export const OPEN_TIMEOUT_MS = 20_000;

/** ready가 값을 줄 때까지 기다린다. 끊김·새 오류·채팅 오류·시간 초과면 그 이유로 던진다. */
function waitFor<T>(ready: (s: State) => T | undefined, failed: (s: State) => string | undefined, ms = OPEN_TIMEOUT_MS): Promise<T> {
  const before = useStore.getState().notice;
  return new Promise<T>((resolve, reject) => {
    const check = (s: State) => {
      const value = ready(s);
      const why = !s.connected ? "서버와 연결이 끊겼습니다" : s.notice && s.notice !== before ? s.notice.message : failed(s);
      if (value === undefined && !why) return;
      done();
      if (value !== undefined) resolve(value);
      else reject(new Error(why));
    };
    const off = useStore.subscribe(check);
    const timer = setTimeout(() => {
      done();
      reject(new Error("채팅이 열리지 않았습니다"));
    }, ms);
    function done() {
      off();
      clearTimeout(timer);
    }
    check(useStore.getState());
  });
}

async function openChat(target: Target, appId: AppId): Promise<{ workspaceId: string; chatId: string; dir: string }> {
  const s = useStore.getState();
  if (!s.connected) throw new Error("서버와 연결이 끊겼습니다");
  let workspace = s.workspaces.find((w) => (target.mode === "ask" ? w.chat : w.id === target.workspaceId && !w.chat));
  if (!workspace) {
    if (target.mode !== "ask") throw new Error("고른 워크스페이스가 닫혔습니다. 다시 골라 주세요");
    s.openChatSpace();
    workspace = await waitFor((n) => n.workspaces.find((w) => w.chat), () => undefined);
  }
  useStore.getState().selectWorkspace(workspace.id);
  const { id: workspaceId, dir } = workspace;
  const chatId = useStore.getState().newChat({ outside: true, ...(target.mode === "goal" ? { harness: "claude" } : {}) });
  if (!chatId) throw new Error("새 채팅을 열 수 없습니다. 에이전트가 설치돼 있는지 확인해 주세요");
  const key = chatKey(workspaceId, chatId);
  try {
    await waitFor(
      (n) => (n.chats[key]?.ready ? true : undefined),
      (n) => (!n.chats[key] ? "채팅이 닫혔습니다" : n.chats[key]!.notice?.message),
    );
  } catch (e) {
    // 열리지 않은 빈 탭은 남기지 않는다. 글은 상자에 그대로 있다.
    if (useStore.getState().workspaces.some((w) => w.id === workspaceId && w.chats.includes(chatId))) {
      useStore.getState().selectWorkspace(workspaceId);
      useStore.getState().closeChat(chatId);
    }
    throw e;
  }
  // 맡긴 페이지를 보며 쓸 수 있게 앱 탭을 왼쪽에, 새 채팅을 옆에 둔다.
  const panes = usePanes.getState();
  const layout = panes.layouts[workspaceId];
  if (layout) {
    const app = { kind: "app", appId } as const;
    panes.reveal(workspaceId, layout.focused, app);
    panes.showBeside(workspaceId, app, { kind: "chat", chatId });
  }
  return { workspaceId, chatId, dir };
}

export const useHandoff = create<HandoffState>()((set, get) => ({
  box: null,
  busy: false,
  error: "",
  open: (appId, appName, guestId, item) => set({ box: { appId, appName, guestId, item, body: bodyOf(item), edited: false, note: "" }, error: "" }),
  edit: (patch) => set((s) => (s.box ? { box: { ...s.box, ...patch, edited: s.box.edited || patch.body !== undefined } } : s)),
  async widen() {
    const box = get().box;
    if (!box || get().busy) return;
    set({ busy: true, error: "" });
    const reply: HandoffReply = await window.gaon!.handoffWiden!(box.guestId).catch(() => ({ ok: false, reason: "더 넓히지 못했습니다" }));
    const now = get().box;
    if (now?.guestId !== box.guestId) return set({ busy: false });
    // 넓히지 못하면 지금 글을 남기고 넓히기만 끈다.
    if (!reply.ok) return set({ busy: false, box: { ...now, item: { ...now.item, canWiden: false } }, error: reply.reason ?? "" });
    set({ busy: false, box: { ...now, item: reply.item, body: bodyOf(reply.item) } });
  },
  close() {
    const box = get().box;
    if (box) window.gaon?.handoffCancel?.(box.guestId);
    set({ box: null, error: "", busy: false });
  },
  async deliver(target) {
    const box = get().box;
    if (!box || get().busy) return;
    set({ busy: true, error: "" });
    try {
      const { workspaceId, chatId, dir } = await openChat(target, box.appId);
      // 여는 동안 사용자가 고친 글을 쓴다.
      const latest = get().box ?? box;
      const text = composeHandoff(latest);
      if (target.mode === "goal") useStore.getState().fillGoal(workspaceId, chatId, text);
      else useStore.getState().fillChat(workspaceId, chatId, text);
      if (target.mode !== "ask") useWebApps.getState().rememberProject(projectKey(latest), dir);
      get().close();
    } catch (e) {
      set({ busy: false, error: e instanceof Error ? e.message : "채팅을 열지 못했습니다" });
    }
  },
}));
