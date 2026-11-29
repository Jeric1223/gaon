import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("gaon", {
  webview: true as const,
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("gaon:pickFolder"),
  setStatus: (s: { badge: number; busy: boolean }) => ipcRenderer.send("gaon:status", s),
});
