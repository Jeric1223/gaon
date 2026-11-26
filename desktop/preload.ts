import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("gaon", {
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("gaon:pickFolder"),
});
