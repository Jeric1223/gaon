import type { TrayItem } from "../shared/tray";
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("gaon", {
  webview: true as const,
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("gaon:pickFolder"),
  /** 실패 이유를 돌려준다(열었으면 ""). 경로는 메인이 정하므로 아무것도 넘기지 않는다. */
  openLogs: (): Promise<string> => ipcRenderer.invoke("gaon:openLogs"),
  showWindow: () => ipcRenderer.send("gaon:show"),
  /** 메뉴 막대에 보여 줄 채팅들. 메인이 검증한다. */
  setTray: (items: TrayItem[]) => ipcRenderer.send("gaon:tray", items),
  /** 메뉴 막대에서 고른 채팅. 돌려받은 함수로 그만 듣는다. */
  onReveal: (f: (to: { workspaceId: string; chatId: string }) => void) => {
    const on = (_e: unknown, to: { workspaceId: string; chatId: string }) => f(to);
    ipcRenderer.on("gaon:reveal", on);
    return () => void ipcRenderer.removeListener("gaon:reveal", on);
  },
  setStatus: (s: { badge: number; responding: number; goals: number; drafts: number }) => ipcRenderer.send("gaon:status", s),
});
