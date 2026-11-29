import { open, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FileView } from "../../shared/protocol";
import type { Workspace } from "../workspace/workspace";

// 뷰어로 보내는 한도. 텍스트는 앞부분만 보여 주고, 이미지는 통째로 보내야 해서 크면 보내지 않는다.
const MAX_TEXT = 512 * 1024;
const MAX_IMAGE = 5 * 1024 * 1024;
// NUL이 있으면 바이너리로 본다(git과 같은 기준). 앞부분만 본다.
const SNIFF = 8000;

const IMAGES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  // <img>로만 그리므로 SVG 안의 스크립트는 돌지 않는다.
  ".svg": "image/svg+xml",
};

async function head(abs: string, n: number): Promise<Buffer> {
  const f = await open(abs, "r");
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await f.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await f.close();
  }
}

/** 파일 뷰어에 보낼 내용. 워크스페이스 밖이면 throw. */
export async function viewFile(ws: Workspace, rel: string): Promise<FileView> {
  const abs = await ws.resolve(rel);
  const s = await stat(abs);
  if (!s.isFile()) throw new Error(`파일이 아닙니다: ${rel}`);
  const mediaType = IMAGES[path.extname(rel).toLowerCase()];
  if (mediaType) {
    if (s.size > MAX_IMAGE) return { kind: "binary", size: s.size };
    return { kind: "image", mediaType, data: (await head(abs, s.size)).toString("base64"), size: s.size };
  }
  const buf = await head(abs, Math.min(s.size, MAX_TEXT));
  if (buf.subarray(0, SNIFF).includes(0)) return { kind: "binary", size: s.size };
  const text = buf.toString("utf8");
  return s.size > MAX_TEXT ? { kind: "text", text, size: s.size, truncated: true } : { kind: "text", text, size: s.size };
}

/** 뷰어에서 고친 내용을 저장한다. 연 뒤로 디스크 내용이 base와 달라졌으면(에이전트·다른 편집기가 고침) 덮어쓰지 않고 throw. */
export async function saveFile(ws: Workspace, rel: string, text: string, base: string): Promise<void> {
  const abs = await ws.resolve(rel);
  if ((await readFile(abs, "utf8")) !== base) throw new Error("파일이 다른 곳에서 바뀌었습니다. 다시 열어 고치세요");
  await writeFile(abs, text);
}

/** 탐색기용 폴더 목록. 폴더(이름 끝 "/") 먼저, 대소문자 무시 정렬. .git은 뺀다. */
export async function listTree(ws: Workspace, dir: string): Promise<string[]> {
  const names = (await ws.readdir(dir)).filter((n) => n !== ".git/");
  const isDir = (n: string) => n.endsWith("/");
  return names.sort((a, b) => Number(isDir(b)) - Number(isDir(a)) || a.localeCompare(b, undefined, { sensitivity: "base" }));
}

// 참고: ruri(MIT) server/finder.ts의 SKIP 목록(사람이 찾지 않는 폴더)을 참고해 고름.
const SKIP = new Set([".git", ".hg", ".svn", "node_modules", "dist", "build", "out", "target", "vendor", "coverage", "__pycache__", ".venv", ".next"]);
const MAX_FILES = 20_000;

/** ⌘P 빠른 열기용 워크스페이스 전체 파일(상대 경로). 링크는 따라가지 않는다. 한도를 넘으면 truncated. */
export async function listAllFiles(ws: Workspace, max = MAX_FILES): Promise<{ paths: string[]; truncated?: true }> {
  const root = await ws.resolve("");
  const paths: string[] = [];
  // 너비 우선: 한도에 걸려도 얕은(자주 여는) 파일이 먼저 남는다.
  const queue = [""];
  while (queue.length > 0) {
    const rel = queue.shift()!;
    const entries = await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) queue.push(p);
      } else if (e.isFile()) {
        if (paths.length >= max) return { paths, truncated: true };
        paths.push(p);
      }
    }
  }
  return { paths };
}
