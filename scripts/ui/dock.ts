// "내 테마"의 Dock 아이콘: 제품의 preload와 메인 쪽 처리를 실제 Electron에서 본다. Dock에 그려진 모습은 읽을 방법이 없어 보지 않는다.
import path from "node:path";
import type { Run } from "../smoke/run";
import { runElectron } from "./electron";

export const dockCheck = (run: Run) => runElectron(run, "scripts/electron/dockMain.ts", { GAON_ICON: path.resolve(import.meta.dirname, "../../build/icon.png") });
