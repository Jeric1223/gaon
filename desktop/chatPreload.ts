// 구글 챗 화면·서비스 워커의 preload. Electron은 서비스 워커 알림(registration.showNotification)을 띄우지 않고
// 성공한 것처럼 끝내므로, 그 호출을 받아 메인 프로세스에 넘긴다(chatNotify.ts).
import { contextBridge, ipcRenderer } from "electron";
import { CHAT_NOTIFY } from "./chatNotify";

contextBridge.executeInMainWorld({
  func: (send: (title: string, body: string) => void) => {
    if (location.origin !== "https://chat.google.com") return;
    ServiceWorkerRegistration.prototype.showNotification = (title, options) => {
      send(String(title), String(options?.body ?? ""));
      return Promise.resolve();
    };
  },
  args: [(title: string, body: string) => ipcRenderer.send(CHAT_NOTIFY, title, body)],
});
