import { open, stat } from "node:fs/promises";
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

/** 탐색기용 폴더 목록. 폴더(이름 끝 "/") 먼저, 대소문자 무시 정렬. .git은 뺀다. */
export async function listTree(ws: Workspace, dir: string): Promise<string[]> {
  const names = (await ws.readdir(dir)).filter((n) => n !== ".git/");
  const isDir = (n: string) => n.endsWith("/");
  return names.sort((a, b) => Number(isDir(b)) - Number(isDir(a)) || a.localeCompare(b, undefined, { sensitivity: "base" }));
}
