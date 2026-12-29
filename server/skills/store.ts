import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Workspace } from "../workspace/workspace";

export interface Skill {
  name: string;
  description: string;
  /** cron 식(분 시 일 월 요일). 앱이 켜져 있으면 Connection.scheduleTick이 맞는 분에 새 채팅으로 돌린다. */
  schedule?: string;
  body: string;
}

export const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

function skillsDir(ws: Workspace): string {
  return path.join(ws.dir, ".claude", "skills");
}

export function parseSkill(text: string): Skill | null {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return null;
  const fm: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) fm[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (!fm.name) return null;
  return { name: fm.name, description: fm.description ?? "", schedule: fm.schedule?.replace(/^(["'])(.*)\1$/, "$2"), body: m[2].replace(/^\n/, "") };
}

export async function listSkills(ws: Workspace): Promise<Skill[]> {
  const entries = await readdir(skillsDir(ws), { withFileTypes: true }).catch(() => []);
  const out: Skill[] = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const text = await readFile(path.join(skillsDir(ws), e.name, "SKILL.md"), "utf8").catch(() => null);
    const skill = text && parseSkill(text);
    if (skill) out.push(skill);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveSkill(ws: Workspace, skill: Skill, opts: { overwrite?: boolean } = {}): Promise<void> {
  if (!NAME_RE.test(skill.name)) throw new Error(`잘못된 스킬 이름: ${skill.name}`);
  const dir = path.join(skillsDir(ws), skill.name);
  const file = path.join(dir, "SKILL.md");
  const exists = await readFile(file).then(() => true, () => false);
  if (exists && !opts.overwrite) throw new Error(`이미 있는 스킬: ${skill.name}`);
  const lines = ["---", `name: ${skill.name}`, `description: ${skill.description.replace(/\s*\n\s*/g, " ")}`];
  if (skill.schedule) lines.push(`schedule: ${skill.schedule.replace(/\s*\n\s*/g, " ")}`);
  lines.push("---", "", skill.body);
  await mkdir(dir, { recursive: true });
  await writeFile(file, lines.join("\n"));
}

export function skillPrompt(skill: Skill): string {
  return skill.body;
}

/** 예약 실행을 승인한 내용의 지문. 실행에 영향을 주는 이름·schedule·본문만 본다(description은 실행되지 않는다). */
export function skillFingerprint(skill: Skill): string {
  return createHash("sha256").update(JSON.stringify([skill.name, skill.schedule ?? "", skill.body])).digest("hex");
}
