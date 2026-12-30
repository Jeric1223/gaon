// 참고: ruri(MIT, justin06lee) server/commands.ts — 프롬프트로 보내면 하네스가 직접 처리하는 명령을 메뉴에 함께 띄우는 방식.
import { readdir } from "node:fs/promises";
import path from "node:path";
import type { CommandInfo } from "../../shared/protocol";
import { listSkills } from "../skills/store";
import type { Workspace } from "../workspace/workspace";

/** Claude Code가 프롬프트로 받으면 직접 처리하는 명령. */
const HARNESS: CommandInfo[] = [
  { name: "compact", kind: "harness", description: "지금까지의 대화를 요약해 컨텍스트를 비웁니다" },
  { name: "context", kind: "harness", description: "컨텍스트 창에 지금 무엇이 들어 있는지" },
  { name: "cost", kind: "harness", description: "이 세션에서 쓴 비용" },
  { name: "init", kind: "harness", description: "이 프로젝트의 CLAUDE.md를 작성합니다" },
  { name: "review", kind: "harness", description: "이 브랜치의 변경을 리뷰합니다" },
];

/**
 * 컴포저의 / 메뉴. 가온은 Claude를 parity "project"로 열어 프로젝트 설정만 읽으므로
 * 스킬과 사용자 명령도 이 폴더의 .claude/ 아래 것만 보인다.
 */
export async function listCommands(ws: Workspace, shared: { name: string; description: string }[] = []): Promise<CommandInfo[]> {
  const out = [...HARNESS];
  for (const s of await listSkills(ws)) out.push({ name: s.name, kind: "skill", ...(s.description ? { description: s.description } : {}) });
  for (const s of shared) out.push({ name: `my:${s.name}`, kind: "skill", ...(s.description ? { description: s.description } : {}) });
  const files = await readdir(path.join(ws.dir, ".claude", "commands")).catch(() => [] as string[]);
  for (const f of files) {
    const name = f.slice(0, -3);
    if (f.endsWith(".md") && !out.some((c) => c.name === name)) out.push({ name, kind: "custom" });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
