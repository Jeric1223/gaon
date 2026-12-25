import { mkdir } from "node:fs/promises";
import { logDir } from "../server/log";

export const OPEN_LOGS = "gaon:openLogs";

/**
 * 설정의 "로그 폴더 열기". 경로는 여기(메인)에서 정하고 화면이 보낸 값은 받지 않는다.
 * 돌려주는 값은 실패 이유이고, 열었으면 빈 문자열이다(shell.openPath와 같은 약속).
 */
export function registerOpenLogs(ipc: { handle(channel: string, listener: () => Promise<string>): void }, openPath: (dir: string) => Promise<string>, dir: () => string = logDir): void {
  ipc.handle(OPEN_LOGS, async () => {
    try {
      // 아직 오류가 한 번도 없었으면 폴더가 없다.
      await mkdir(dir(), { recursive: true, mode: 0o700 });
      return await openPath(dir());
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  });
}
