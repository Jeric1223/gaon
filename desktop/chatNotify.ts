// 구글 챗의 서비스 워커·화면이 부른 showNotification을 macOS 알림으로 띄운다.
import type { App, Session } from "electron";

export const CHAT_NOTIFY = "gaon:chat-notify";
const ORIGIN = "https://chat.google.com";

export interface ChatNotifyDeps {
  app: Pick<App, "on">;
  /** 업무 앱 세션. */
  session: Pick<Session, "registerPreloadScript" | "serviceWorkers">;
  preload: string;
  show(title: string, body: string): void;
}

export function forwardChatNotifications({ app, session, preload, show }: ChatNotifyDeps): void {
  const forward = (url: string, title: unknown, body: unknown) => {
    if (URL.parse(url)?.origin !== ORIGIN || typeof title !== "string" || typeof body !== "string") return;
    show(title.slice(0, 200), body.slice(0, 1000));
  };
  session.registerPreloadScript({ type: "service-worker", filePath: preload });
  session.registerPreloadScript({ type: "frame", filePath: preload });
  // 서비스 워커는 쉬면 멈췄다가 다시 뜬다. 새로 뜰 때마다 한 번씩 듣는다.
  const heard = new WeakSet<object>();
  session.serviceWorkers.on("running-status-changed", ({ versionId, runningStatus }) => {
    if (runningStatus !== "starting") return;
    const worker = session.serviceWorkers.getWorkerFromVersionID(versionId);
    if (!worker || heard.has(worker)) return;
    heard.add(worker);
    worker.ipc.on(CHAT_NOTIFY, (_e, title, body) => forward(worker.scope, title, body));
  });
  app.on("web-contents-created", (_e, contents) => {
    if (contents.session !== (session as Session)) return;
    contents.ipc.on(CHAT_NOTIFY, (e, title, body) => forward(e.senderFrame?.url ?? "", title, body));
  });
}
