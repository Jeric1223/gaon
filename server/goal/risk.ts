import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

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
/** 작업 폴더 안이어도 git 내부나 Claude 설정·훅을 바꾸는 곳. 하위 폴더(서브모듈·중첩 프로젝트)에 있어도 같다. */
const GUARDED = new Set([".git", ".claude"]);

/** 링크를 풀어 실제 경로로 바꾼다. 아직 없는 파일이면 있는 가장 가까운 상위 폴더까지 풀고, 가리키는 곳이 없는 링크도 따라간다. */
function real(p: string, depth = 0): string {
  if (depth > 40) throw new Error("링크가 너무 많이 이어집니다");
  try {
    return realpathSync.native(p);
  } catch {}
  const up = dirname(p);
  if (up === p) return p;
  const parent = real(up, depth);
  if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) return real(resolve(parent, readlinkSync(p)), depth + 1);
  return join(parent, basename(p));
}

export function needsHuman(tool: string, input: unknown, cwd: string): boolean {
  if (tool === "AskUserQuestion") return QUESTION.test(JSON.stringify(input ?? {}));
  const i = (input ?? {}) as { command?: unknown; file_path?: unknown; notebook_path?: unknown };
  if (tool === "Bash") return COMMANDS.some((p) => p.test(String(i.command ?? "")));
  if (!WRITERS.has(tool)) return false;
  try {
    const rel = relative(real(resolve(cwd)), real(resolve(cwd, String(i.file_path ?? i.notebook_path ?? ""))));
    // macOS 기본 파일 시스템은 대소문자를 가리지 않아 .Claude도 .claude다.
    return rel.startsWith("..") || isAbsolute(rel) || rel.split(sep).some((part) => GUARDED.has(part.toLowerCase()));
  } catch {
    return true;
  }
}
