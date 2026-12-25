import { open, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FileView } from "../../shared/protocol";
import type { Workspace } from "../workspace/workspace";

// 뷰어로 보내는 한도. 텍스트는 앞부분만 보여 주고, 이미지는 통째로 보내야 해서 크면 보내지 않는다.
const MAX_TEXT = 512 * 1024;
export const MAX_IMAGE = 5 * 1024 * 1024;
const MAX_PDF = 20 * 1024 * 1024;
// NUL이 있으면 바이너리로 본다(git과 같은 기준). 앞부분만 본다.
const SNIFF = 8000;

export const IMAGES: Record<string, string> = {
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

const BOMS = [
  { encoding: "utf-8", bom: Buffer.from([0xef, 0xbb, 0xbf]) },
  { encoding: "utf-16le", bom: Buffer.from([0xff, 0xfe]) },
  { encoding: "utf-16be", bom: Buffer.from([0xfe, 0xff]) },
] as const;

/**
 * 텍스트 파일을 읽는다. 바이너리면 null. 인코딩은 BOM이 있거나 바른 UTF-8일 때만 안다.
 * 저장해도 원본 바이트를 되살릴 수 없으면 readOnly에 이유를 담는다. partial은 앞부분만 읽어 글자가 중간에 잘렸을 수 있다는 뜻.
 */
function decode(buf: Buffer, partial = false) {
  const found = BOMS.find((b) => buf.subarray(0, b.bom.length).equals(b.bom));
  const encoding = found?.encoding ?? "utf-8";
  const bom = found?.bom ?? Buffer.alloc(0);
  const utf16 = encoding !== "utf-8";
  if (!utf16 && buf.subarray(0, SNIFF).includes(0)) return null;
  const body = buf.subarray(bom.length);
  let text: string;
  let readOnly: string | undefined;
  try {
    text = new TextDecoder(encoding, { fatal: !partial, ignoreBOM: true }).decode(body);
  } catch {
    text = new TextDecoder(encoding, { ignoreBOM: true }).decode(body);
    readOnly = found ? `BOM은 ${encoding.toUpperCase()}인데 읽을 수 없는 바이트가 있습니다` : "UTF-8이 아니어서 인코딩을 확실히 알 수 없습니다(EUC-KR 등)";
  }
  if (utf16 && text.includes("\0")) return null;
  // 편집기(textarea)는 줄바꿈을 모두 LF로 바꾼다. 전부 CRLF면 저장할 때 되돌리고, 섞였거나 CR만 있으면 되돌릴 수 없다.
  const crlf = text.includes("\r\n");
  if (/\r(?!\n)/.test(text) || (crlf && /(?<!\r)\n/.test(text))) readOnly ??= "줄바꿈이 섞여 있거나 CR만 써서 그대로 저장할 수 없습니다";
  const encode = (next: string) => {
    const out = Buffer.from(crlf ? next.replace(/\r?\n/g, "\r\n") : next, utf16 ? "utf16le" : "utf8");
    if (encoding === "utf-16be") out.swap16();
    return Buffer.concat([bom, out]);
  };
  return { text, readOnly, encode };
}

/** 파일 뷰어에 보낼 내용. 워크스페이스 밖이면 throw. */
export async function viewFile(ws: Workspace, rel: string): Promise<FileView> {
  const abs = await ws.resolve(rel);
  const s = await stat(abs).catch((e: NodeJS.ErrnoException) => {
    throw e.code === "ENOENT" ? new Error(`파일이 없습니다(지워졌거나 옮겨졌습니다): ${rel}`) : e;
  });
  if (!s.isFile()) throw new Error(`파일이 아닙니다: ${rel}`);
  const mediaType = IMAGES[path.extname(rel).toLowerCase()];
  if (mediaType) {
    if (s.size > MAX_IMAGE) return { kind: "binary", size: s.size };
    return { kind: "image", mediaType, data: (await head(abs, s.size)).toString("base64"), size: s.size };
  }
  if (path.extname(rel).toLowerCase() === ".pdf") {
    if (s.size > MAX_PDF) return { kind: "binary", size: s.size };
    return { kind: "pdf", data: (await head(abs, s.size)).toString("base64"), size: s.size };
  }
  const buf = await head(abs, Math.min(s.size, MAX_TEXT));
  const truncated = s.size > MAX_TEXT;
  const doc = decode(buf, truncated);
  if (!doc) return { kind: "binary", size: s.size };
  return { kind: "text", text: doc.text, size: s.size, ...(truncated && { truncated }), ...(doc.readOnly && { readOnly: doc.readOnly }) };
}

/**
 * 편집기에서 고친 내용을 저장한다. 연 뒤로 디스크 내용이 base와 달라졌으면(에이전트·다른 편집기가 고침) 덮어쓰지 않고 throw.
 * force면 그래도 덮어쓴다(사용자가 충돌을 보고 고른 경우). 인코딩·BOM·줄바꿈은 원본을 따른다.
 */
export async function saveFile(ws: Workspace, rel: string, text: string, base: string, force = false): Promise<void> {
  const abs = await ws.resolve(rel);
  const doc = decode(await readFile(abs));
  if (!doc || doc.readOnly) throw new Error(`읽기 전용 파일입니다: ${doc?.readOnly ?? "바이너리 파일입니다"}`);
  if (!force && doc.text !== base) throw new Error("파일이 다른 곳에서 바뀌었습니다. 다시 열어 고치세요");
  await writeFile(abs, doc.encode(text));
}

/** 탐색기용 폴더 목록. 폴더(이름 끝 "/") 먼저, 대소문자 무시 정렬. .git은 뺀다(worktree에서는 폴더가 아니라 파일). */
export async function listTree(ws: Workspace, dir: string): Promise<string[]> {
  const names = (await ws.readdir(dir)).filter((n) => n !== ".git/" && n !== ".git");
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
      } else if (e.isFile() && e.name !== ".git") {
        if (paths.length >= max) return { paths, truncated: true };
        paths.push(p);
      }
    }
  }
  return { paths };
}
