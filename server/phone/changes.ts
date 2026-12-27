import type { FileDiff, GitStatus } from "../../shared/protocol";
import { gitDiff, gitStatus } from "../git/status";
import { cut } from "./view";

/** 한 줄이 아주 긴 파일(압축한 스크립트 등)이 폰을 채우지 않게 자른다. 줄 수는 git/diff.ts가 줄인다. */
const MAX_LINE = 1000;

/** 워크스페이스 폴더 안에서 바뀐 파일. 저장소의 일부만 연 워크스페이스에서 바깥 폴더의 파일은 보이지 않는다. */
export async function phoneChanges(dir: string): Promise<{ repo: boolean; branch: string; files: GitStatus["files"]; truncated?: true }> {
  const s = await gitStatus(dir);
  if (!s) return { repo: false, branch: "", files: [] };
  const files = s.files.filter((f) => !s.prefix || f.path.startsWith(s.prefix));
  return { repo: true, branch: s.branch, files, ...(s.truncated ? { truncated: true as const } : {}) };
}

/**
 * 파일 하나의 변경. 폰이 보낸 경로를 바로 읽지 않고, 지금 git이 바뀌었다고 한 파일과 글자까지 같을 때만 읽는다.
 * 그래서 절대 경로, "..", git이 무시하는 파일(.env 등), 바뀌지 않은 파일은 읽을 수 없다.
 */
export async function phoneDiff(dir: string, path: string): Promise<{ diff: FileDiff | null; error?: string }> {
  const { files } = await phoneChanges(dir);
  if (!files.some((f) => f.path === path)) throw new Error("바뀐 파일 목록에 없는 파일입니다");
  try {
    const diff = await gitDiff(dir, path);
    return { diff: diff && { ...diff, hunks: diff.hunks.map((h) => ({ ...h, lines: h.lines.map((l) => ({ ...l, text: cut(l.text, MAX_LINE) })) })) } };
  } catch (e) {
    // git 오류 글에는 이 컴퓨터의 경로와 명령이 들어 있다. 우리가 쓴 이유만 보낸다.
    const why = e instanceof Error && !("cmd" in e) && !("code" in e) ? e.message : "변경을 읽지 못했습니다";
    return { diff: null, error: why };
  }
}
