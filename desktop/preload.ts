import { contextBridge, ipcRenderer } from "electron";
import type { PickReply } from "../shared/inspect";

contextBridge.exposeInMainWorld("gaon", {
  webview: true as const,
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("gaon:pickFolder"),
  /** 실패 이유를 돌려준다(열었으면 ""). 경로는 메인이 정하므로 아무것도 넘기지 않는다. */
  openLogs: (): Promise<string> => ipcRenderer.invoke("gaon:openLogs"),
  /** 브라우저 칸 webview에서 요소를 하나 고르게 한다. 어느 webview를 읽을 수 있는지는 메인이 정한다. */
  inspectPick: (id: number, options?: { file?: boolean }): Promise<PickReply> => ipcRenderer.invoke("gaon:inspect:pick", id, options),
  inspectCancel: (id: number) => ipcRenderer.send("gaon:inspect:cancel", id),
  setStatus: (s: { badge: number; responding: number; goals: number; drafts: number }) => ipcRenderer.send("gaon:status", s),
});
