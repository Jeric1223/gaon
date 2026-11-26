import type { PackMcp, PackManifest } from "../../shared/pack";
import type { Workspace } from "../workspace/workspace";

export type ExposureResult = { ok: true } | { ok: false; reasons: string[] };

// 에이전트가 게이트웨이를 우회해 commit 도구를 직접 쥘 수 있는 설정 파일들.
const CONFIG_FILES = [".mcp.json", ".claude/settings.json", ".claude/settings.local.json"];

// 비-플래그 인자에서 패키지 버전 접미사(@latest, @1.2.3)를 뗀다. 스코프의 선행 @는 유지.
const positional = (args: string[]) => args.filter((a) => !a.startsWith("-")).map((a) => a.replace(/(?<=.)@[^/@]*$/, ""));

// 같은 서버로 본다: 팩의 비-플래그 인자(패키지명 등)가 버전 접미사를 뗀 채 전부 포함.
// 서버 이름·runner(command)·인자 순서·추가 플래그·버전은 우회 수단이므로 무시한다.
// node /path/… 처럼 패키지명이 드러나지 않는 등록은 감지할 수 없다.
function sameServer(pack: PackMcp, cfg: unknown): boolean {
  if (!cfg || typeof cfg !== "object") return false;
  const { command, args } = cfg as { command?: unknown; args?: unknown };
  const cfgArgs = Array.isArray(args) ? args.filter((a): a is string => typeof a === "string") : [];
  const want = positional(pack.args);
  if (want.length === 0) return command === pack.command && JSON.stringify(cfgArgs) === JSON.stringify(pack.args);
  const have = new Set(positional(cfgArgs));
  return want.every((a) => have.has(a));
}

/** 워크스페이스 설정이 팩의 commit 도구 서버를 에이전트에 직접 노출하는지 검사한다. 불확실하면 거부. */
export async function inspectMcpExposure(ws: Workspace, mcp: PackManifest["mcp"]): Promise<ExposureResult> {
  const guarded = Object.values(mcp ?? {}).filter((m) => Object.values(m.tools).includes("commit"));
  if (guarded.length === 0) return { ok: true };

  const reasons: string[] = [];
  for (const rel of CONFIG_FILES) {
    if (!(await ws.stat(rel))) continue;
    let servers: Record<string, unknown> = {};
    try {
      const json = JSON.parse(await ws.readFile(rel));
      if (json?.mcpServers && typeof json.mcpServers === "object") servers = json.mcpServers;
    } catch {
      reasons.push(`${rel}: 읽거나 해석할 수 없어 안전을 확인하지 못했습니다`);
      continue;
    }
    for (const [name, cfg] of Object.entries(servers)) {
      if (guarded.some((m) => sameServer(m, cfg))) {
        reasons.push(`${rel}: "${name}" 서버가 주문 실행(commit) 도구를 에이전트에 직접 노출합니다`);
      }
    }
  }
  return reasons.length ? { ok: false, reasons } : { ok: true };
}
