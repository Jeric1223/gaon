// 업무 앱 화면을 실제 Electron webview에서 본다. 가짜 https 페이지만 열고 실제 사이트는 부르지 않는다.
import { serveApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { runElectron } from "./electron";

export async function webappsCheck(run: Run): Promise<void> {
  await runElectron(run, "scripts/electron/webappsMain.ts", { GAON_CHECK_URL: await serveApp(run) });
}
