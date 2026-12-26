// 앱 창과 webview의 제한(이 컴퓨터의 개발 서버만, 앱 권한 없음)을 실제 Electron에서 본다.
import type { Run } from "../smoke/run";
import { runElectron } from "./electron";

export const guardCheck = (run: Run) => runElectron(run, "scripts/electron/guardMain.ts");
