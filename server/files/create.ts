import { lstat, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Workspace } from "../workspace/workspace";

const within = (root: string, target: string) => target === root || target.startsWith(root + path.sep);

/**
 * 워크스페이스 안에 빈 Markdown 파일을 만든다. 이미 있으면 그대로 두고 existed를 알린다.
 * rel은 웹소켓으로 온 값이라 여기서 확인한다: 절대 경로, "..", 밖을 가리키는 링크는 거부한다.
 */
export async function createMarkdown(ws: Workspace, rel: unknown): Promise<{ path: string; existed?: true }> {
  if (typeof rel !== "string" || rel.includes("\0") || path.isAbsolute(rel) || rel.split("/").includes("..")) throw new Error("워크스페이스 안의 상대 경로만 쓸 수 있습니다");
  const clean = path.normalize(rel);
  if (path.extname(clean).toLowerCase() !== ".md") throw new Error("파일 이름은 .md로 끝나야 합니다");
  const abs = await ws.resolve(clean);
  const root = await realpath(ws.dir);
  const parent = await realpath(path.dirname(abs)).catch(() => {
    throw new Error(`폴더가 없습니다: ${path.dirname(clean)}`);
  });
  const outside = () => new Error(`워크스페이스 밖 경로: ${rel}`);
  if (!within(root, parent)) throw outside();
  const target = path.join(parent, path.basename(abs));
  try {
    // wx: 있으면(끊긴 링크 포함) 실패한다. 덮어쓰지 않는다.
    await writeFile(target, "", { flag: "wx" });
    return { path: clean };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  if ((await lstat(target)).isSymbolicLink()) {
    const real = await realpath(target).catch(() => null);
    if (!real || !within(root, real)) throw outside();
  }
  if (!(await stat(target)).isFile()) throw new Error(`파일이 아닙니다: ${clean}`);
  return { path: clean, existed: true };
}
