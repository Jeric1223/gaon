import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PackManifest } from "../../shared/pack";
import type { PackDiff } from "../../shared/protocol";

/** 키를 정렬한 JSON. 같은 내용이면 키 순서와 관계없이 같은 문자열이 된다. */
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]));
  return v;
}

/** 승인이 필요한 부분(id·mcp·guard·secrets)의 지문. id는 비밀값 네임스페이스라 포함한다. */
export function mcpFingerprint(m: PackManifest): string {
  const { id, mcp, guard, secrets } = m;
  return createHash("sha256").update(JSON.stringify(sorted({ id, mcp, guard, secrets }))).digest("hex");
}

/** 승인이 필요한 부분 중 prev와 달라진 키. prev가 없으면 next에 있는 키가 모두 달라진 것이다. */
export function packDiff(prev: PackManifest | undefined, next: PackManifest): PackDiff {
  const diff: PackDiff = {};
  for (const k of ["id", "mcp", "guard", "secrets"] as const) {
    if (JSON.stringify(sorted(prev?.[k])) !== JSON.stringify(sorted(next[k]))) diff[k] = true;
  }
  return diff;
}

/** 워크스페이스별로 사용자가 승인한 지문. 워크스페이스 밖에 두어 에이전트가 파일만 고쳐 승인본을 바꾸지 못하게 한다. */
export class TrustStore {
  private cache?: Record<string, string>;
  /** file이 없으면 메모리에만 둔다(테스트용). */
  constructor(private file?: string) {}

  private async load(): Promise<Record<string, string>> {
    if (this.cache) return this.cache;
    const text = this.file ? await readFile(this.file, "utf8").catch(() => "{}") : "{}";
    this.cache = JSON.parse(text) as Record<string, string>;
    return this.cache;
  }

  async get(wsDir: string): Promise<string | undefined> {
    return (await this.load())[wsDir];
  }

  async set(wsDir: string, fp: string): Promise<void> {
    const all = await this.load();
    all[wsDir] = fp;
    if (!this.file) return;
    await mkdir(path.dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify(all, null, 2) + "\n");
  }
}
