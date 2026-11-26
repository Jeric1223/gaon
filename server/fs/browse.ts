import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export type BrowseEntry = { name: string; kind: "dir" };

export interface BrowseResult {
  path: string;
  parent: string | null;
  entries: BrowseEntry[];
  error?: string;
}

function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") ? path.join(homedir(), p.slice(1)) : p;
}

/** 절대 경로(또는 ~)의 하위 폴더만 나열한다. 워크스페이스와 무관한 폴더 선택창용. */
export async function listBrowseDir(dir?: string): Promise<BrowseResult> {
  const raw = (dir ?? "").trim();
  const abs = path.resolve(expandHome(raw === "" ? homedir() : raw));
  const parent = abs === path.parse(abs).root ? null : path.dirname(abs);
  const s = await stat(abs).catch(() => null);
  if (!s) return { path: abs, parent, entries: [], error: `폴더를 찾을 수 없습니다: ${dir ?? abs}` };
  if (!s.isDirectory()) return { path: abs, parent, entries: [], error: `폴더가 아닙니다: ${dir ?? abs}` };
  const names = await readdir(abs, { withFileTypes: true }).catch(() => null);
  // macOS 보호 폴더 등. 예외로 던지면 선택창이 이전 목록에 멈춘 채 아무 안내가 없다.
  if (!names) return { path: abs, parent, entries: [], error: `폴더를 읽을 수 없습니다(권한): ${abs}` };
  const entries = names
    .filter((e) => e.isDirectory())
    .map((e) => ({ name: e.name, kind: "dir" as const }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { path: abs, parent, entries };
}
