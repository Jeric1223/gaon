import type { TrayItem } from "../shared/tray";
import { contextBridge, ipcRenderer, webFrame } from "electron";
import type { PickReply } from "../shared/inspect";
import type { HandoffReply } from "../shared/handoff";
import type { PageLog, PageLogCounts } from "../shared/pageLog";
import { APP_OPEN } from "../shared/webApps";

// 확대·축소: 화면이 초점이 있는 터미널·채팅을 바꿨다고 하지 않으면 앱 전체를 바꾼다. 화면이 아직 안 떴어도 된다.
let onZoom: ((dir: "in" | "out" | "reset") => boolean) | undefined;
ipcRenderer.on("gaon:zoom", (_e, dir: "in" | "out" | "reset") => {
  if (!onZoom?.(dir)) webFrame.setZoomLevel(dir === "reset" ? 0 : webFrame.getZoomLevel() + (dir === "in" ? 0.5 : -0.5));
});

contextBridge.exposeInMainWorld("gaon", {
  onZoom: (handler: (dir: "in" | "out" | "reset") => boolean) => void (onZoom = handler),
  webview: true as const,
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("gaon:pickFolder"),
  /** 실패 이유를 돌려준다(열었으면 ""). 경로는 메인이 정하므로 아무것도 넘기지 않는다. */
  openLogs: (): Promise<string> => ipcRenderer.invoke("gaon:openLogs"),
  showWindow: () => ipcRenderer.send("gaon:show"),
  /** 크롬 즐겨찾기. 어느 파일을 읽을지는 메인이 정한다. */
  chromeBookmarks: () => ipcRenderer.invoke("gaon:bookmarks"),
  /** "내 테마"의 Dock 아이콘(256px PNG data URL), null이면 원래 아이콘. 메인이 검증한다. */
  setDockIcon: (png: string | null) => ipcRenderer.send("gaon:dockIcon", png),
  /** 메뉴 막대에 보여 줄 채팅들. 메인이 검증한다. */
  setTray: (items: TrayItem[]) => ipcRenderer.send("gaon:tray", items),
  /** 메뉴 막대에서 고른 채팅. 돌려받은 함수로 그만 듣는다. */
  onReveal: (f: (to: { workspaceId: string; chatId: string }) => void) => {
    const on = (_e: unknown, to: { workspaceId: string; chatId: string }) => f(to);
    ipcRenderer.on("gaon:reveal", on);
    return () => void ipcRenderer.removeListener("gaon:reveal", on);
  },
  /** 브라우저 칸 webview에서 요소를 하나 고르게 한다. 어느 webview를 읽을 수 있는지는 메인이 정한다. */
  inspectPick: (id: number, options?: { file?: boolean }): Promise<PickReply> => ipcRenderer.invoke("gaon:inspect:pick", id, options),
  inspectCancel: (id: number) => ipcRenderer.send("gaon:inspect:cancel", id),
  /** 브라우저 칸 화면의 콘솔 오류·실패 요청 수가 바뀌면 알려 준다. 돌려주는 함수를 부르면 그만 듣는다. */
  onPageLog: (listener: (id: number, counts: PageLogCounts) => void) => {
    const on = (_e: unknown, id: number, counts: PageLogCounts) => listener(id, counts);
    ipcRenderer.on("gaon:pagelog", on);
    return () => void ipcRenderer.removeListener("gaon:pagelog", on);
  },
  readPageLog: (id: number): Promise<PageLog | null> => ipcRenderer.invoke("gaon:pagelog:read", id),
  /** 업무 앱 화면이 새 창으로 열려던 https 주소. 돌려주는 함수를 부르면 그만 듣는다. */
  onAppOpen: (listener: (url: string) => void) => {
    const on = (_e: unknown, url: string) => listener(url);
    ipcRenderer.on(APP_OPEN, on);
    return () => void ipcRenderer.removeListener(APP_OPEN, on);
  },
  /** 업무 앱 webview에서 맡길 요소를 고르게 한다. 어느 webview를 읽을 수 있는지는 메인이 정한다. */
  handoffPick: (id: number): Promise<HandoffReply> => ipcRenderer.invoke("gaon:handoff:pick", id),
  handoffWiden: (id: number): Promise<HandoffReply> => ipcRenderer.invoke("gaon:handoff:widen", id),
  handoffCancel: (id: number) => ipcRenderer.send("gaon:handoff:cancel", id),
  /** 드래그한 글을 오른쪽 클릭 메뉴에서 맡겼다. 돌려주는 함수를 부르면 그만 듣는다. */
  onHandoffSelection: (listener: (id: number, reply: HandoffReply) => void) => {
    const on = (_e: unknown, id: number, reply: HandoffReply) => listener(id, reply);
    ipcRenderer.on("gaon:handoff:selection", on);
    return () => void ipcRenderer.removeListener("gaon:handoff:selection", on);
  },
  setStatus: (s: { badge: number; responding: number; goals: number; drafts: number }) => ipcRenderer.send("gaon:status", s),
});
