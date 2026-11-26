import type { PackManifest } from "./pack";

/** 에이전트가 제안하는 스킬 초안. 수락하면 스킬 마법사를 이 값으로 미리 채운다. */
export interface SkillDraft {
  name: string;
  description: string;
  body: string;
  schedule?: string;
}

/** 팩 저장 전에 사용자가 직접 확인한 위험 항목. 초안의 commit 도구·MCP command와 같아야 저장된다. */
export interface PackConfirmation {
  commitTools: string[];
  commands: string[];
}

/** 초안에서 사용자가 직접 확인해야 하는 위험 항목: commit 등급 도구와 실행될 MCP command. */
export function riskOf(draft: PackManifest): PackConfirmation {
  const servers = Object.values(draft.mcp ?? {});
  return {
    commitTools: [...new Set(servers.flatMap((s) => Object.entries(s.tools).filter(([, g]) => g === "commit").map(([t]) => t)))],
    commands: [...new Set(servers.map((s) => s.command))],
  };
}
