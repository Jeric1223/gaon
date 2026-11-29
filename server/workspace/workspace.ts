import { cp, lstat, mkdir, readdir, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { BRAND } from "../../shared/brand";
import type { LoadedPack, PackManifest } from "../../shared/pack";
import { loadPack } from "../packs/loader";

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

/** 워크스페이스에 붙은 팩들의 부모 폴더. */
export const packsRoot = (ws: Workspace) => path.join(ws.settingsDir, "packs");

/** 워크스페이스에 붙은 팩 하나의 폴더. 에이전트가 고치는 사본이며 원본(packs/)과 따로 산다. */
export const packDir = (ws: Workspace, id: string) => path.join(packsRoot(ws), id);

const alreadyAttached = (id: string) => new Error(`이미 붙어 있는 팩입니다: ${id}`);

/** 팩 매니페스트와 widgets/를 워크스페이스로 복사한다. 이미 붙어 있으면 사용자가 고친 것을 지키려고 거부한다. */
export async function attachPack(ws: Workspace, pack: LoadedPack): Promise<void> {
  const dir = packDir(ws, pack.manifest.id);
  if (await stat(path.join(dir, "pack.json")).catch(() => null)) throw alreadyAttached(pack.manifest.id);
  await mkdir(dir, { recursive: true });
  const widgets = path.join(pack.dir, "widgets");
  if (await stat(widgets).catch(() => null)) await cp(widgets, path.join(dir, "widgets"), { recursive: true });
  await writeFile(path.join(dir, "pack.json"), JSON.stringify(pack.manifest, null, 2) + "\n");
}

/** 워크스페이스에서 쓰던 팩을 dest(내 팩 폴더)에 저장한다. 다른 폴더에서 attachPack으로 붙일 수 있게 된다.
 *  매니페스트는 호출자가 넘긴 승인본만 쓰고, widgets/는 링크를 따라가지 않고 건너뛴다(에이전트가 만든 링크로 밖의 파일을 끌어오지 못하게). */
export async function exportPack(pack: LoadedPack, dest: string): Promise<void> {
  if (await stat(path.join(dest, "pack.json")).catch(() => null)) throw new Error(`이미 저장된 팩입니다: ${pack.manifest.id}`);
  await mkdir(dest, { recursive: true });
  const widgets = path.join(pack.dir, "widgets");
  if (await stat(widgets).catch(() => null)) {
    await cp(widgets, path.join(dest, "widgets"), { recursive: true, filter: async (src) => !(await lstat(src)).isSymbolicLink() });
  }
  await writeFile(path.join(dest, "pack.json"), JSON.stringify(pack.manifest, null, 2) + "\n");
}

const BLANK_DASHBOARD = `<style>body{color:var(--fg);background:var(--bg);font:14px system-ui;padding:24px}button{margin-top:12px}</style>
<h2>빈 대시보드</h2>
<p>채팅에서 이 화면에 무엇을 보여 줄지 말해 보세요. 예: "매일 할 일 목록을 표로 보여 줘"</p>
<button onclick="gaon.openChat()">채팅 열기</button>
`;

/** 이름만 정한 빈 팩을 워크스페이스에 만든다. 이후는 채팅으로 .gaon/packs/<id>/를 고쳐 채운다. */
export async function createBlankPack(ws: Workspace, id: string, name: string): Promise<PackManifest> {
  const dir = packDir(ws, id);
  if (await stat(path.join(dir, "pack.json")).catch(() => null)) throw alreadyAttached(id);
  const manifest: PackManifest = {
    id, name, description: "", onboarding: [], summary: [],
    tabs: [{ id: "dashboard", title: "대시보드", widgets: [{ type: "custom", entry: "widgets/dashboard.html", permissions: ["chat.open"] }] }],
  };
  await mkdir(path.join(dir, "widgets"), { recursive: true });
  await writeFile(path.join(dir, "widgets/dashboard.html"), BLANK_DASHBOARD);
  await writeFile(path.join(dir, "pack.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

/** 옛 단일 팩 폴더(.gaon/pack)를 .gaon/packs/<id>로 옮긴다. 이미 같은 id가 있거나 매니페스트를 못 읽으면 그대로 둔다. */
async function migrateLegacyPack(ws: Workspace): Promise<void> {
  const legacy = path.join(ws.settingsDir, "pack");
  const text = await readFile(path.join(legacy, "pack.json"), "utf8").catch(() => null);
  if (text === null) return;
  const id = (() => {
    try {
      return (JSON.parse(text) as { id?: unknown }).id;
    } catch {
      return undefined;
    }
  })();
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(id)) return;
  const dest = packDir(ws, id);
  if (await stat(dest).catch(() => null)) return;
  await mkdir(packsRoot(ws), { recursive: true });
  await rename(legacy, dest);
}

/** 붙은 팩의 id(폴더 이름) 목록. 옛 .gaon/pack은 먼저 옮긴다. pack.json이 깨진 팩도 목록에는 든다. */
export async function listPackIds(ws: Workspace): Promise<string[]> {
  await migrateLegacyPack(ws);
  const entries = await readdir(packsRoot(ws), { withFileTypes: true }).catch(() => []);
  const ids: string[] = [];
  for (const e of entries) if (e.isDirectory() && (await stat(path.join(packsRoot(ws), e.name, "pack.json")).catch(() => null))) ids.push(e.name);
  return ids.sort();
}

/** 붙은 팩이 없으면 null. pack.json이 깨졌으면 throw. */
export async function readWorkspacePack(ws: Workspace, id: string): Promise<LoadedPack | null> {
  const dir = packDir(ws, id);
  if (!(await stat(path.join(dir, "pack.json")).catch(() => null))) return null;
  return loadPack(dir);
}
