// 모든 프로젝트와 일반 채팅에서 쓰는 스킬(~/.gaon/shared-skills). Claude에는 로컬 플러그인으로 실어 이름이 /my:<이름>이 된다.
// 사용자의 ~/.claude를 통째로 읽지 않으려고 가온 폴더를 따로 둔다. 모든 곳에 실리므로 권한·명령이 생길 수 있는 스킬은 받지 않는다.
import { existsSync, readdirSync } from "node:fs";
import { cp, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { BRAND } from "../../shared/brand";
import { skillRisk } from "../packs/skillGuard";
import type { Workspace } from "../workspace/workspace";
import { listSkills, NAME_RE, parseSkill, saveSkill, type Skill } from "./store";

/** 플러그인 이름. 스킬을 /my:<이름>으로 부른다. */
export const SHARED_PREFIX = "my";

export class SharedSkills {
  constructor(private root: string = path.join(homedir(), BRAND.settingsDir, "shared-skills")) {}

  /** 저장 배치가 프로젝트와 같아(.claude/skills) 같은 함수로 읽고 쓴다. 플러그인 표시는 root에 둔다. */
  private get ws(): Workspace {
    return { dir: path.join(this.root, "home") } as Workspace;
  }
  private get skills(): string {
    return path.join(this.ws.dir, ".claude", "skills");
  }
  /** Claude에 실을 플러그인 폴더. 스킬이 하나도 없으면 undefined. */
  plugin(): string | undefined {
    const dir = path.join(this.ws.dir, ".claude");
    const any = existsSync(this.skills) && readdirSync(this.skills, { withFileTypes: true }).some((e) => e.isDirectory() && existsSync(path.join(this.skills, e.name, "SKILL.md")));
    return any ? dir : undefined;
  }
  list(): Promise<Skill[]> {
    return listSkills(this.ws);
  }
  private async manifest(): Promise<void> {
    const dir = path.join(this.ws.dir, ".claude", ".claude-plugin");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "plugin.json"), JSON.stringify({ name: SHARED_PREFIX, version: "1.0.0", description: "가온에서 모든 곳에 쓰기로 한 스킬" }));
  }
  private check(skillMd: string): void {
    if (parseSkill(skillMd)?.schedule) throw new Error("반복 일정이 있는 스킬은 프로젝트에서만 돕니다");
    const risk = skillRisk(skillMd);
    if (risk) throw new Error(`모든 곳에서 쓸 수 없는 스킬입니다. 승인 없이 권한이나 명령이 생길 수 있습니다 (${risk})`);
  }
  async save(skill: Skill): Promise<void> {
    if (skill.schedule) throw new Error("반복 일정이 있는 스킬은 프로젝트에서만 돕니다");
    this.check(`---\nname: ${skill.name}\ndescription: ${skill.description.replace(/\s*\n\s*/g, " ")}\n---\n\n${skill.body}`);
    await saveSkill(this.ws, skill);
    await this.manifest();
  }
  /** 프로젝트의 스킬 폴더를 옮겨 온다. */
  async share(ws: Workspace, name: string): Promise<void> {
    const from = this.dirIn(ws, name);
    await noLinks(from);
    this.check(await readFile(path.join(from, "SKILL.md"), "utf8"));
    await move(from, this.dirIn(this.ws, name));
    await this.manifest();
  }
  /** 다시 프로젝트 하나의 스킬로 돌린다. */
  async unshare(ws: Workspace, name: string): Promise<void> {
    await move(this.dirIn(this.ws, name), this.dirIn(ws, name));
  }
  private dirIn(ws: Workspace, name: string): string {
    if (!NAME_RE.test(name)) throw new Error(`잘못된 스킬 이름: ${name}`);
    return path.join(ws.dir, ".claude", "skills", name);
  }
}

/** 링크는 밖의 파일을 가리킬 수 있어 받지 않는다. */
async function noLinks(dir: string): Promise<void> {
  const s = await lstat(dir);
  if (s.isSymbolicLink()) throw new Error("링크가 든 스킬은 옮길 수 없습니다");
  if (s.isDirectory()) for (const name of await readdir(dir)) await noLinks(path.join(dir, name));
}

/** 있는 것은 덮어쓰지 않는다. 디스크가 다르면 복사한 뒤 원본을 지운다. */
async function move(from: string, to: string): Promise<void> {
  if (!existsSync(from)) throw new Error("옮길 스킬이 없습니다");
  if (existsSync(to)) throw new Error("옮길 곳에 같은 이름의 스킬이 있습니다");
  await mkdir(path.dirname(to), { recursive: true });
  try {
    await rename(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    await cp(from, to, { recursive: true, errorOnExist: true, force: false });
    await rm(from, { recursive: true });
  }
}
