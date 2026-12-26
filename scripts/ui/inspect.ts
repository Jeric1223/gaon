// 브라우저 칸의 요소 고르기를 실제 Electron webview에서 본다.
import { serveApp } from "../smoke/app";
import type { Run } from "../smoke/run";
import { runElectron } from "./electron";

export async function inspectCheck(run: Run): Promise<void> {
  await runElectron(run, "scripts/electron/inspectMain.ts", { GAON_CHECK_URL: await serveApp(run) });
}
