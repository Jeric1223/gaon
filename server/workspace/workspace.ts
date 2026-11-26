import { cp, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { BRAND } from "../../shared/brand";
import type { LoadedPack } from "../../shared/pack";

export interface Workspace {
  dir: string;
  readFile(rel: string): Promise<string>;
  stat(rel: string): Promise<{ mtimeMs: number } | null>;
  /** 폴더의 하위 항목. 폴더는 이름 끝에 "/". 없는 폴더는 []. */
  readdir(rel: string): Promise<string[]>;
  /** 워크스페이스 안의 절대 경로. 밖(.., 절대 경로, 밖을 가리키는 링크)이면 throw. */
  resolve(rel: string): Promise<string>;
  /** 앱 상태 폴더. 지연 생성되며 열기만으로는 만들지 않는다. */
  settingsDir: string;
}

function within(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function makeWorkspace(dir: string): Workspace {
  const root = path.resolve(dir);

  async function resolveInside(rel: string): Promise<string> {
    const abs = path.resolve(root, rel);
    if (path.isAbsolute(rel) || !within(root, abs)) throw new Error(`워크스페이스 밖 경로: ${rel}`);
    // 심볼릭 링크로 밖을 가리키는 경우까지 차단 (파일이 있을 때만 realpath 가능)
    const real = await realpath(abs).catch(() => null);
    if (real && !within(await realpath(root), real)) throw new Error(`워크스페이스 밖 경로: ${rel}`);
    return abs;
  }

  return {
    dir: root,
    settingsDir: path.join(root, BRAND.settingsDir),
    async readFile(rel) {
      return readFile(await resolveInside(rel), "utf8");
    },
    async stat(rel) {
      const s = await stat(await resolveInside(rel)).catch(() => null);
      return s ? { mtimeMs: s.mtimeMs } : null;
    },
    resolve: resolveInside,
    async readdir(rel) {
      const entries = await readdir(await resolveInside(rel), { withFileTypes: true }).catch(() => []);
      return entries.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
    },
  };
}

/** 사용자가 입력한 `~`, `~/x`를 홈 폴더 기준으로 푼다. */
function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") ? path.join(homedir(), p.slice(1)) : p;
}

/** 기존 폴더를 연다. 파일을 쓰지 않는다. */
export async function openWorkspace(dir: string, _pack?: LoadedPack): Promise<Workspace> {
  const abs = expandHome(dir.trim());
  const s = await stat(abs).catch(() => null);
  if (!s) throw new Error(`폴더를 찾을 수 없습니다: ${dir}`);
  if (!s.isDirectory()) throw new Error(`폴더가 아닙니다: ${dir}`);
  return makeWorkspace(abs);
}

/** 팩 템플릿을 복사해 새 워크스페이스를 만든다. 비어 있지 않은 폴더는 거부. */
export async function createWorkspace(dir: string, pack: LoadedPack): Promise<Workspace> {
  const existing = await readdir(dir).catch(() => null);
  if (existing && existing.length > 0) throw new Error(`폴더가 비어 있지 않습니다: ${dir}`);
  for (const t of pack.manifest.templates ?? ["templates"]) {
    const dest = path.join(dir, t.replace(/^templates\/?/, ""));
    await cp(path.join(pack.dir, t), dest, { recursive: true });
  }
  return makeWorkspace(dir);
}
