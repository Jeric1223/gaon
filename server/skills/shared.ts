// 모든 프로젝트와 일반 채팅에서 쓰는 스킬(~/.gaon/shared-skills). Claude에는 로컬 플러그인으로 실어 이름이 /my:<이름>이 된다.
// 사용자의 ~/.claude를 통째로 읽지 않으려고 가온 폴더를 따로 둔다. 모든 곳에 실리므로 권한·명령이 생길 수 있는 스킬은 받지 않는다.
import { existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, lstat, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { BRAND } from "../../shared/brand";
import { skillRisk } from "../packs/skillGuard";
import type { Workspace } from "../workspace/workspace";
import { listSkills, NAME_RE, parseSkill, saveSkill, type Skill } from "./store";

/** 플러그인 이름. 스킬을 /my:<이름>으로 부른다. */
export const SHARED_PREFIX = "my";

/** 링크가 든 스킬은 가리키는 원본 경로를 사용자가 확인해야 복사한다. */
export class LinkConfirm extends Error {
  constructor(readonly links: string[]) {
    super("링크가 든 스킬은 원본 경로를 확인해야 올릴 수 있습니다");
  }
}

/** 복사해 올린 링크 스킬의 원본. links는 스킬 폴더 안의 자리(rel, ""이면 폴더 자체)와 대상, targets는 사용자가 확인한 모든 대상. */
type Origin = { links: { rel: string; to: string }[]; targets: string[]; digest: string };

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
  /** linked는 링크의 복사본, changed는 올린 뒤에 원본이 달라진 것. */
  async list(): Promise<(Skill & { linked?: boolean; changed?: boolean })[]> {
    const origins = await this.origins();
    return Promise.all(
      (await listSkills(this.ws)).map(async (skill) => {
        const o = origins[skill.name];
        if (!o) return skill;
        const digest = await digestOf(o.links).catch(() => "");
        return { ...skill, linked: true, changed: digest !== o.digest };
      }),
    );
  }
  private async origins(): Promise<Record<string, Origin>> {
    try {
      return JSON.parse(await readFile(path.join(this.root, "origins.json"), "utf8")) as Record<string, Origin>;
    } catch {
      return {};
    }
  }
  private async setOrigin(name: string, origin: Origin | undefined): Promise<void> {
    const all = await this.origins();
    if (!origin && !all[name]) return;
    if (origin) all[name] = origin;
    else delete all[name];
    await mkdir(this.root, { recursive: true });
    await writeFile(path.join(this.root, "origins.json"), JSON.stringify(all, null, 2));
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
    // 직접 고쳐 저장한 것은 원본을 따라가지 않는다.
    await this.setOrigin(skill.name, undefined);
    await this.manifest();
  }
  /** 프로젝트의 스킬 폴더를 옮겨 온다. 링크가 있으면 confirmed가 가리키는 대상과 같을 때만 내용을 복사한다(원본은 건드리지 않는다). */
  async share(ws: Workspace, name: string, confirmed: string[] = []): Promise<void> {
    const from = this.dirIn(ws, name);
    const to = this.dirIn(this.ws, name);
    if (!existsSync(from)) throw new Error("옮길 스킬이 없습니다");
    if (existsSync(to)) throw new Error("옮길 곳에 같은 이름의 스킬이 있습니다");
    const tree = await scan(from);
    if (!tree.links.length) {
      this.check(await readFile(path.join(from, "SKILL.md"), "utf8"));
      await move(from, to);
      await this.setOrigin(name, undefined);
    } else {
      const targets = unique(tree.links.map((l) => l.to));
      if (targets.join("\n") !== unique(confirmed).join("\n")) throw new LinkConfirm(targets);
      const links = topLinks(tree.links);
      await this.build(to, tree.files);
      await this.setOrigin(name, { links, targets, digest: await digestOf(links) });
      await rm(from, { recursive: true, force: true });
    }
    await this.manifest();
  }
  /** 원본을 다시 복사한다. 처음에 확인하지 않은 대상이 생겼으면 다시 묻는다. */
  async refresh(name: string, confirmed: string[] = []): Promise<void> {
    const to = this.dirIn(this.ws, name);
    const o = (await this.origins())[name];
    if (!o) throw new Error("원본을 따라가는 스킬이 아닙니다");
    // 링크가 아니었던 파일은 지금 복사본에서, 링크였던 자리는 원본에서 가져온다.
    const kept = (await scan(to)).files.filter((f) => !o.links.some((l) => under(f.rel, l.rel)));
    const trees = await Promise.all(o.links.map((l) => scan(l.to, l.rel)));
    const found = unique([...o.links.map((l) => l.to), ...trees.flatMap((t) => t.links.map((l) => l.to))]);
    const known = new Set([...o.targets, ...confirmed]);
    if (found.some((t) => !known.has(t))) throw new LinkConfirm(found);
    await this.build(to, [...kept, ...trees.flatMap((t) => t.files)]);
    await this.setOrigin(name, { links: o.links, targets: found, digest: await digestOf(o.links) });
  }
  /** 임시 폴더에 복사해 검사한 뒤에야 to를 만들거나 갈아 끼운다. */
  private async build(to: string, files: ScannedFile[]): Promise<void> {
    await mkdir(path.dirname(to), { recursive: true });
    const tmp = await mkdtemp(path.join(this.root, ".tmp-"));
    try {
      const next = path.join(tmp, "next");
      for (const f of files) {
        await mkdir(path.dirname(path.join(next, f.rel)), { recursive: true });
        await copyFile(f.from, path.join(next, f.rel));
      }
      const md = await readFile(path.join(next, "SKILL.md"), "utf8").catch(() => {
        throw new Error("SKILL.md가 없는 스킬입니다");
      });
      this.check(md);
      if (existsSync(to)) await rename(to, path.join(tmp, "old"));
      await rename(next, to);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  /** 다시 프로젝트 하나의 스킬로 돌린다. 링크에서 복사한 것은 링크를 다시 만든다. */
  async unshare(ws: Workspace, name: string): Promise<void> {
    const from = this.dirIn(this.ws, name);
    const to = this.dirIn(ws, name);
    await move(from, to);
    const o = (await this.origins())[name];
    if (!o) return;
    // 원본이 사라진 자리는 복사본을 남긴다.
    for (const l of o.links.filter((l) => existsSync(l.to))) {
      const at = path.join(to, l.rel);
      await rm(at, { recursive: true, force: true });
      await mkdir(path.dirname(at), { recursive: true });
      await symlink(l.to, at);
    }
    await this.setOrigin(name, undefined);
  }
  private dirIn(ws: Workspace, name: string): string {
    if (!NAME_RE.test(name)) throw new Error(`잘못된 스킬 이름: ${name}`);
    return path.join(ws.dir, ".claude", "skills", name);
  }
}

type ScannedFile = { rel: string; from: string };
type Tree = { files: ScannedFile[]; links: { rel: string; to: string }[] };

const MAX_FILES = 200;
const MAX_BYTES = 5_000_000;
const unique = (list: string[]) => [...new Set(list)].sort();
const under = (rel: string, dir: string) => dir === "" || rel === dir || rel.startsWith(dir + path.sep);
/** 다른 링크 안에 있는 링크는 다시 만들 필요가 없다. */
const topLinks = (links: Tree["links"]) => links.filter((l) => !links.some((o) => o !== l && under(l.rel, o.rel)));

/** 링크를 따라가며 파일을 모은다. 홈 폴더처럼 큰 곳을 가리키는 링크는 상한에서 멈춘다. */
async function scan(root: string, rootRel = ""): Promise<Tree> {
  const tree: Tree = { files: [], links: [] };
  let bytes = 0;
  const walk = async (at: string, rel: string, depth: number): Promise<void> => {
    if (depth > 8) throw new Error("스킬 폴더가 너무 깊습니다");
    let real = at;
    if ((await lstat(at)).isSymbolicLink()) {
      real = await realpath(at).catch(() => {
        throw new Error(`링크가 가리키는 파일이 없습니다: ${at}`);
      });
      tree.links.push({ rel, to: real });
    }
    const s = await stat(real);
    if (s.isDirectory()) {
      for (const n of (await readdir(real)).sort()) await walk(path.join(real, n), path.join(rel, n), depth + 1);
      return;
    }
    if (!s.isFile()) throw new Error(`복사할 수 없는 파일입니다: ${real}`);
    bytes += s.size;
    if (tree.files.push({ rel, from: real }) > MAX_FILES || bytes > MAX_BYTES) throw new Error("스킬이 너무 큽니다(파일 200개, 5MB까지)");
  };
  await walk(root, rootRel, 0);
  return tree;
}

/** 링크 자리의 원본 내용 지문. */
async function digestOf(links: Origin["links"]): Promise<string> {
  const hash = createHash("sha256");
  for (const l of links) for (const f of (await scan(l.to, l.rel)).files) hash.update(JSON.stringify([f.rel, (await readFile(f.from)).toString("base64")]));
  return hash.digest("hex");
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
