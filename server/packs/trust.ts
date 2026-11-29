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

/** tool.read로 MCP를 부를 수 있는 위젯과 그 도구 목록. 도구 없는 위젯은 MCP에 닿지 않아 승인 대상이 아니다. */
function widgetGrants(m: PackManifest): { entry: string; tools: string[] }[] | undefined {
  const grants = m.tabs.flatMap((t) => t.widgets).flatMap((w) => (w.type === "custom" && w.permissions.includes("tool.read") && w.tools?.length ? [{ entry: w.entry, tools: [...w.tools].sort() }] : []));
  return grants.length ? grants.sort((a, b) => a.entry.localeCompare(b.entry)) : undefined;
}

/** 주기적으로 MCP를 부르는 기록과 그 도구·인자·주기. pick은 로컬 CSV 열 구성일 뿐이라 승인 대상이 아니다. */
function recordGrants(m: PackManifest) {
  const grants = (m.records ?? []).map((r) => ({ name: r.name, tool: r.tool, args: r.args ?? {}, every: r.every, at: r.at }));
  return grants.length ? grants.sort((a, b) => a.name.localeCompare(b.name)) : undefined;
}

function trusted(m: PackManifest) {
  return { id: m.id, mcp: m.mcp, guard: m.guard, secrets: m.secrets, network: m.network, widgets: widgetGrants(m), records: recordGrants(m) };
}

/** 사용자가 승인한 내용의 지문. mcpFingerprint에 위젯의 도구 권한과 기록의 도구·주기까지 더한다. */
export function trustFingerprint(m: PackManifest): string {
  return createHash("sha256").update(JSON.stringify(sorted(trusted(m)))).digest("hex");
}

/** 승인이 필요한 부분 중 prev와 달라진 항목의 이전 값과 새 값. prev가 없으면 next에 있는 항목이 모두 달라진 것이다. */
export function packDiff(prev: PackManifest | undefined, next: PackManifest): PackDiff {
  const before = prev && trusted(prev);
  const after = trusted(next);
  const diff: PackDiff = {};
  for (const k of ["id", "mcp", "guard", "secrets", "network", "widgets", "records"] as const) {
    if (JSON.stringify(sorted(before?.[k])) !== JSON.stringify(sorted(after[k]))) diff[k] = { before: before?.[k], after: after[k] };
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
