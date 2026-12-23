import { isAbsolute, relative, resolve } from "node:path";

/**
 * 비서에게 맡기지 않고 사람에게 물을 요청. 판단을 모델의 말에만 맡기지 않기 위한 최소한의 그물이다.
 * 막을 것만 적은 목록이라 빠지는 경우가 있다(스크립트 안에서 지우는 등).
 */
const COMMANDS: RegExp[] = [
  /\brm\s+(-\S*[rRf]|--recursive|--force)/,
  /\bfind\b.*\s-delete\b/,
  /\bgit\b[^;&|]*\s(push|reset\s+--hard|clean\s+-\S*f|branch\s+(-D|--delete)|tag\s+(-d|--delete)|checkout\s+(--\s+)?\.|restore|stash\s+(drop|clear|pop))/,
  /\bgh\s+(repo\s+delete|pr\s+merge|release\s+(create|delete))/,
  /\b(sudo|mkfs|shutdown|reboot)\b|\bdd\s+if=/,
  /\b(drop\s+(table|database|schema)|truncate\s+table|delete\s+from|insert\s+into|alter\s+table|update\s+\S+\s+set)\b/i,
  /\baws\b.*\b(rm|rb|delete|remove|terminate|create|put|update)[\w-]*\b/,
  /\bkubectl\s+(delete|apply)\b|\bterraform\s+(apply|destroy)\b/,
  /\b(curl|wget)\b.*\|\s*(sudo\s+)?(ba|z)?sh\b/,
  /\b(npm|bun|yarn|pnpm)\s+publish\b/,
];
const QUESTION = /삭제|지우|지워|덮어|초기화|배포|결제|푸시|병합|delete|drop|remove|deploy|push|reset|overwrite|publish|force|merge/i;
const WRITERS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

export function needsHuman(tool: string, input: unknown, cwd: string): boolean {
  if (tool === "AskUserQuestion") return QUESTION.test(JSON.stringify(input ?? {}));
  const i = (input ?? {}) as { command?: unknown; file_path?: unknown; notebook_path?: unknown };
  if (tool === "Bash") return COMMANDS.some((p) => p.test(String(i.command ?? "")));
  if (!WRITERS.has(tool)) return false;
  const rel = relative(cwd, resolve(cwd, String(i.file_path ?? i.notebook_path ?? "")));
  return rel.startsWith("..") || isAbsolute(rel);
}
