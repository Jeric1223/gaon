import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { LoadedPack } from "../../shared/pack";
import { packSchema } from "./schema";

export async function loadPack(dir: string): Promise<LoadedPack> {
  const raw = await readFile(path.join(dir, "pack.json"), "utf8");
  const parsed = packSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(`팩 로드 실패 (${dir}): ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  return { manifest: parsed.data, dir };
}

/** 각 root 아래의 하위 폴더 중 pack.json이 있는 것만 로드한다. 깨진 팩은 전체를 막지 않고 건너뛴다. */
export async function listPacks(roots: string[]): Promise<LoadedPack[]> {
  const packs: LoadedPack[] = [];
  for (const root of roots) {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      try {
        packs.push(await loadPack(path.join(root, e.name)));
      } catch {
        // pack.json 없음/검증 실패 → 목록에서 제외
      }
    }
  }
  return packs;
}
