// 파일 되돌리기의 안전 조건. 되돌리기는 파일을 덮거나 지우므로, 같은 폴더에서 누가 파일을 고치는 동안에는 하지 않는다.
import type { RewindFilesResult } from "@anthropic-ai/claude-agent-sdk";
import { stat } from "node:fs/promises";
import path from "node:path";

/** 창(연결)이 여럿이어도 같이 봐야 해서 서버 프로세스에 하나만 둔다. 항목은 턴·되돌리기마다 새 객체. */
export const activeTurns = new Set<{ cwd: string }>();
export const activeRewinds = new Set<{ cwd: string }>();

const inside = (dir: string, target: string) => target === dir || target.startsWith(dir + path.sep);

/** 한쪽이 다른 쪽 안에 있어도 같은 폴더로 본다(상위 폴더를 연 채팅도 같은 파일을 고친다). */
export const overlaps = (set: ReadonlySet<{ cwd: string }>, cwd: string) => [...set].some((x) => inside(x.cwd, cwd) || inside(cwd, x.cwd));

/** 바뀔 파일 중에 응답 중인 폴더의 것이 있는가(작업 폴더 밖 파일도 되돌아간다). */
export const touchesActive = (files: string[]) => files.some((f) => [...activeTurns].some((x) => inside(x.cwd, f)));

/** 미리보기와 실행 사이에 달라졌는지 보는 값: 대상·줄 수와 지금 파일의 수정 시각·크기. */
export async function fingerprint(r: RewindFilesResult): Promise<string> {
  const files = await Promise.all(
    [...(r.filesChanged ?? [])].sort().map(async (f) => [f, await stat(f).then((s) => `${s.mtimeMs}:${s.size}`, () => "-")]),
  );
  return JSON.stringify([files, r.insertions ?? 0, r.deletions ?? 0]);
}

/** 작업 폴더 안의 파일은 상대 경로로 보여 준다. */
export const displayPath = (cwd: string, file: string) => (inside(cwd, file) ? path.relative(cwd, file) : file);

/** CLI의 영어 사유를 화면에 보일 말로. 모르는 것은 그대로 보여 준다. */
export function rewindError(message?: string): string {
  if (message?.includes("No file checkpoint found")) return "이 메시지에는 파일 체크포인트가 없어 되돌릴 수 없습니다. 체크포인트 없이 진행한 대화일 수 있습니다.";
  if (message?.includes("File rewinding is not enabled")) return "이 세션은 파일 체크포인트가 꺼져 있어 되돌릴 수 없습니다.";
  if (message?.includes("No files were restored")) return "파일을 하나도 되돌리지 못했습니다. 백업이 없거나 파일을 고칠 수 없습니다.";
  return `되돌릴 수 없습니다${message ? `: ${message}` : ""}`;
}
