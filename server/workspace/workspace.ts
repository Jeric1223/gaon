import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, cp, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { BRAND } from "../../shared/brand";
import type { LoadedPack, PackManifest } from "../../shared/pack";
import { loadPack } from "../packs/loader";
import { skillRisk } from "../packs/skillGuard";
import { listSkills, parseSkill } from "../skills/store";

export interface Workspace {
  dir: string;
  readFile(rel: string): Promise<string>;
  stat(rel: string): Promise<{ mtimeMs: number } | null>;
  /** 폴더의 하위 항목. 폴더는 이름 끝에 "/". 없는 폴더는 []. */
  readdir(rel: string): Promise<string[]>;
  /** 워크스페이스 안의 절대 경로. 밖(.., 절대 경로, 밖을 가리키는 링크)이면 throw. */
  resolve(rel: string): Promise<string>;
  /** 앱 상태 폴더. 지연 생성되며 열기만으로는 만들지 않는다. */
  settingsDir: string;
}

function within(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function makeWorkspace(dir: string): Workspace {
  const root = path.resolve(dir);

  async function resolveInside(rel: string): Promise<string> {
    const abs = path.resolve(root, rel);
    if (path.isAbsolute(rel) || !within(root, abs)) throw new Error(`워크스페이스 밖 경로: ${rel}`);
    // 심볼릭 링크로 밖을 가리키는 경우까지 차단 (파일이 있을 때만 realpath 가능)
    const real = await realpath(abs).catch(() => null);
    if (real && !within(await realpath(root), real)) throw new Error(`워크스페이스 밖 경로: ${rel}`);
    return abs;
  }

  return {
    dir: root,
    settingsDir: path.join(root, BRAND.settingsDir),
    async readFile(rel) {
      return readFile(await resolveInside(rel), "utf8");
    },
    async stat(rel) {
      const s = await stat(await resolveInside(rel)).catch(() => null);
      return s ? { mtimeMs: s.mtimeMs } : null;
    },
    resolve: resolveInside,
    async readdir(rel) {
      const entries = await readdir(await resolveInside(rel), { withFileTypes: true }).catch(() => []);
      return entries.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
    },
  };
}

/** 사용자가 입력한 `~`, `~/x`를 홈 폴더 기준으로 푼다. */
function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") ? path.join(homedir(), p.slice(1)) : p;
}

/** 기존 폴더를 연다. 파일을 쓰지 않는다. */
export async function openWorkspace(dir: string, _pack?: LoadedPack): Promise<Workspace> {
  const abs = expandHome(dir.trim());
  const s = await stat(abs).catch(() => null);
  if (!s) throw new Error(`폴더를 찾을 수 없습니다: ${dir}`);
  if (!s.isDirectory()) throw new Error(`폴더가 아닙니다: ${dir}`);
  return makeWorkspace(abs);
}

/** 팩 템플릿을 복사해 새 워크스페이스를 만든다. 비어 있지 않은 폴더는 거부. templates가 없으면 빈 폴더다. */
export async function createWorkspace(dir: string, pack: LoadedPack): Promise<Workspace> {
  const existing = await readdir(dir).catch(() => null);
  if (existing && existing.length > 0) throw new Error(`폴더가 비어 있지 않습니다: ${dir}`);
  // 붙일 수 없는 팩이면 아무것도 쓰기 전에 거부한다.
  const { templates } = await scanPack(pack);
  await mkdir(dir, { recursive: true });
  await allOrNothing(async (out) => {
    for (const e of templates) {
      if (e.dir) await out.mkdirs(path.join(dir, e.to));
      else await out.copy(e.from, path.join(dir, e.to));
    }
  });
  return makeWorkspace(dir);
}

/** 워크스페이스에 붙은 팩들의 부모 폴더. */
export const packsRoot = (ws: Workspace) => path.join(ws.settingsDir, "packs");

/** 워크스페이스에 붙은 팩 하나의 폴더. 에이전트가 고치는 사본이며 원본(packs/)과 따로 산다. */
export const packDir = (ws: Workspace, id: string) => path.join(packsRoot(ws), id);

const alreadyAttached = (id: string) => new Error(`이미 붙어 있는 팩입니다: ${id}`);

/** 팩 폴더에서 매니페스트와 함께 옮기는 폴더. 모두 선택이다. */
const PACK_PARTS = ["widgets", "skills", "scripts", "docs", "templates"];
/** 팩이 프로젝트에 넣은 스킬의 기록(.gaon/packs/<id>/installed.json). 저장(export)에는 들어가지 않는다. */
const INSTALLED = "installed.json";

const templateRoots = (m: PackManifest) => (m.templates ?? ["templates"]).map((t) => path.posix.normalize(t).replace(/\/$/, ""));
const packParts = (m: PackManifest) => [...new Set([...PACK_PARTS, ...templateRoots(m)])];
const lstatOrNull = (p: string) => lstat(p).catch(() => null);

/** rel을 따라가는 길에 링크가 있는지. */
export async function throughLink(root: string, rel: string): Promise<boolean> {
  let at = root;
  for (const seg of rel.split("/")) {
    at = path.join(at, seg);
    if ((await lstatOrNull(at))?.isSymbolicLink()) return true;
  }
  return false;
}

export interface Entry {
  from: string;
  /** 대상 폴더 기준 경로(`/` 구분) */
  to: string;
  dir: boolean;
}

/** root/rel 아래의 폴더와 파일. 링크는 따라가지 않고 links에 모은다. 없으면 빈 목록. */
export async function walk(root: string, rel: string, links: string[]): Promise<Entry[]> {
  if (await throughLink(root, rel)) {
    links.push(rel);
    return [];
  }
  const from = path.join(root, rel);
  const s = await lstatOrNull(from);
  if (s?.isFile()) return [{ from, to: rel, dir: false }];
  if (!s?.isDirectory()) return [];
  const out: Entry[] = [{ from, to: rel, dir: true }];
  for (const name of (await readdir(from)).sort()) out.push(...(await walk(root, path.posix.join(rel, name), links)));
  return out;
}

/** 팩이 넣으면 승인 없이 명령이 돌거나 권한이 늘어나는 곳(.claude 설정·훅, 플러그인, MCP 설정, git, 가온 설정). .claude는 skills만 받는다. */
export function isGuardedPath(rel: string): boolean {
  const segs = rel.toLowerCase().split("/");
  return (
    segs[0] === BRAND.settingsDir ||
    segs.at(-2) === "agents" && segs.at(-1) === "openai.yaml" ||
    segs.some((s, i) => [".git", ".codex", ".mcp.json", ".claude-plugin"].includes(s) || (s === ".claude" && i + 1 < segs.length && segs[i + 1] !== "skills"))
  );
}

/** 팩에서 옮길 것. parts는 팩 사본에, templates는 프로젝트 폴더에 간다. 링크나 막힌 경로가 있으면 throw. */
async function scanPack(pack: LoadedPack): Promise<{ parts: Entry[]; templates: Entry[] }> {
  const links: string[] = [];
  const parts: Entry[] = [];
  for (const part of packParts(pack.manifest)) parts.push(...(await walk(pack.dir, part, links)));
  const templates: Entry[] = [];
  for (const root of templateRoots(pack.manifest)) {
    const base = root.replace(/^templates(\/|$)/, "");
    for (const e of await walk(pack.dir, root, links)) {
      const to = path.posix.join(base, path.posix.relative(root, e.to));
      if (to !== ".") templates.push({ ...e, to });
    }
  }
  if (links.length) throw new Error(`팩에 링크가 있어 복사할 수 없습니다: ${[...new Set(links)].join(", ")}`);
  // skills/는 .claude/skills/에 들어가므로 템플릿과 같이 본다.
  const installed = [...templates, ...parts.filter((e) => e.to.startsWith("skills/"))];
  const guarded = installed.filter((e) => isGuardedPath(e.to));
  if (guarded.length) throw new Error(`팩이 설정 파일을 넣으려 해서 복사할 수 없습니다: ${guarded.map((e) => e.to).join(", ")}`);
  for (const e of installed) {
    if (e.dir || path.posix.basename(e.to).toLowerCase() !== "skill.md") continue;
    const risk = skillRisk(await readFile(e.from, "utf8"));
    if (risk) throw new Error(`승인 없이 권한이나 명령이 생길 수 있는 스킬이라 복사할 수 없습니다: ${e.to} (${risk})`);
  }
  return { parts, templates };
}

/** 새로 만든 것만 기억하며 쓰고, 중간에 실패하면 그것만 지운다. 있는 파일은 덮어쓰지 않는다. */
export async function allOrNothing(run: (out: { mkdirs(abs: string): Promise<void>; copy(from: string, to: string): Promise<void>; write(to: string, text: string): Promise<void> }) => Promise<void>): Promise<void> {
  const made: { path: string; dir: boolean }[] = [];
  async function mkdirs(abs: string): Promise<void> {
    const missing: string[] = [];
    for (let p = abs; !(await lstatOrNull(p)) && p !== path.dirname(p); p = path.dirname(p)) missing.unshift(p);
    for (const p of missing) {
      await mkdir(p);
      made.push({ path: p, dir: true });
    }
  }
  try {
    await run({
      mkdirs,
      async copy(from, to) {
        await mkdirs(path.dirname(to));
        await copyFile(from, to, constants.COPYFILE_EXCL);
        made.push({ path: to, dir: false });
      },
      async write(to, text) {
        await mkdirs(path.dirname(to));
        await writeFile(to, text, { flag: "wx" });
        made.push({ path: to, dir: false });
      },
    });
  } catch (e) {
    for (const m of made.reverse()) await (m.dir ? rmdir(m.path) : unlink(m.path)).catch(() => {});
    throw e;
  }
}

/** 워크스페이스의 rel에 쓰거나 지워도 안인지 본다. 거쳐 가는 링크가 밖을 가리키거나 끊겨 있으면 throw. */
export async function assertInside(ws: Workspace, rel: string): Promise<void> {
  const root = await realpath(ws.dir);
  let at = ws.dir;
  for (const seg of rel.split("/")) {
    at = path.join(at, seg);
    if (!(await lstatOrNull(at))?.isSymbolicLink()) continue;
    const real = await realpath(at).catch(() => null);
    if (!real || !within(root, real)) throw new Error(`워크스페이스 밖을 가리키는 링크가 있습니다: ${rel}`);
  }
}

/** 폴더 내용의 지문. 이름·종류·파일 내용이 같으면 같다. */
async function treeHash(entries: Entry[], base: string): Promise<string> {
  const lines: string[] = [];
  for (const e of entries) {
    const s = await lstat(e.from);
    const body = s.isDirectory() ? "dir" : s.isSymbolicLink() ? `link:${await readlink(e.from)}` : createHash("sha256").update(await readFile(e.from)).digest("hex");
    lines.push(JSON.stringify([path.posix.relative(base, e.to), body]));
  }
  return createHash("sha256").update(lines.sort().join("\n")).digest("hex");
}

/** 설치된 스킬 폴더의 지금 지문. 진짜 폴더가 아니면 null. */
export async function folderHash(dir: string): Promise<string | null> {
  if (!(await lstatOrNull(dir))?.isDirectory()) return null;
  const list = async (rel: string): Promise<Entry[]> => {
    const from = path.join(dir, rel);
    const s = await lstat(from);
    const self = { from, to: rel || ".", dir: s.isDirectory() };
    if (!s.isDirectory()) return [self];
    const children = await Promise.all((await readdir(from)).map((n) => list(path.posix.join(rel, n))));
    return [self, ...children.flat()];
  };
  return treeHash(await list(""), ".");
}

const skillDir = (name: string) => `.claude/skills/${name}`;

/** skills: 팩이 넣은 스킬과 그때의 지문. pending: 팩이 승인되면 넣을 스킬(pack 사본의 skills/ 아래 이름). */
export interface Installed {
  skills: Record<string, string>;
  pending: string[];
}

const skillName = (name: unknown): name is string => typeof name === "string" && !["", ".", ".."].includes(name) && !/[/\\]/.test(name);

export async function readInstalled(ws: Workspace, id: string): Promise<Installed> {
  try {
    const { skills, pending } = JSON.parse(await readFile(path.join(packDir(ws, id), INSTALLED), "utf8")) as { skills?: Record<string, unknown>; pending?: unknown };
    return {
      skills: Object.fromEntries(Object.entries(skills ?? {}).filter((e): e is [string, string] => typeof e[1] === "string" && skillName(e[0]))),
      pending: Array.isArray(pending) ? pending.filter(skillName) : [],
    };
  } catch {
    return { skills: {}, pending: [] };
  }
}

export async function writeInstalled(ws: Workspace, id: string, change: (now: Installed) => Installed): Promise<void> {
  const next = change(await readInstalled(ws, id));
  const file = path.join(packDir(ws, id), INSTALLED);
  await assertInside(ws, path.relative(ws.dir, file).split(path.sep).join("/"));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(next, null, 2) + "\n");
}

/** 승인된 팩의 기다리던 스킬을 .claude/skills/에 넣는다. 같은 이름이 있거나 안전하지 않으면 넣지 않는다. 넣은 이름을 돌려준다. */
export async function installSkills(ws: Workspace, id: string): Promise<string[]> {
  const { pending } = await readInstalled(ws, id);
  if (!pending.length) return [];
  const done: Record<string, string> = {};
  for (const name of pending) {
    const links: string[] = [];
    const base = `skills/${name}`;
    const entries = await walk(packDir(ws, id), base, links);
    const md = entries.filter((e) => !e.dir && path.posix.basename(e.to).toLowerCase() === "skill.md");
    const risky = await Promise.all(md.map(async (e) => skillRisk(await readFile(e.from, "utf8"))));
    if (links.length || !md.length || risky.some(Boolean) || entries.some((e) => isGuardedPath(`.claude/${e.to}`))) continue;
    const targets = entries.map((e) => ({ ...e, rel: path.posix.join(skillDir(name), path.posix.relative(base, e.to)) }));
    for (const t of targets) await assertInside(ws, t.rel);
    if (await lstatOrNull(path.join(ws.dir, skillDir(name)))) continue;
    await allOrNothing(async (out) => {
      for (const t of targets) await (t.dir ? out.mkdirs(path.join(ws.dir, t.rel)) : out.copy(t.from, path.join(ws.dir, t.rel)));
    });
    done[name] = await treeHash(entries, base);
  }
  await writeInstalled(ws, id, (now) => ({ skills: { ...now.skills, ...done }, pending: now.pending.filter((n) => !pending.includes(n)) }));
  return Object.keys(done);
}

/** 팩이 여러 개일 때 다른 팩도 같은 스킬을 넣었다고 적었는지. */
async function installedByOthers(ws: Workspace, id: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const other of await listPackIds(ws)) if (other !== id) Object.assign(out, (await readInstalled(ws, other)).skills);
  return out;
}

/**
 * 팩을 붙인다. 매니페스트와 widgets/·skills/·scripts/·docs/·templates/를 팩 사본에 두고,
 * 스킬은 .claude/skills/에, 템플릿은 프로젝트 폴더에 복사한다. 있는 파일은 덮어쓰지 않으며 건너뛴 것을 돌려준다.
 * 같은 이름의 스킬이 있으면 그 스킬은 폴더째 건너뛴다. 실패하면 이번에 만든 것만 지운다.
 * 이미 붙어 있으면 사용자가 고친 것을 지키려고 거부한다. 스크립트는 복사만 하고 실행하지 않는다.
 */
export async function attachPack(ws: Workspace, pack: LoadedPack): Promise<{ skipped: string[] }> {
  const { id } = pack.manifest;
  const dir = packDir(ws, id);
  if (await stat(path.join(dir, "pack.json")).catch(() => null)) throw alreadyAttached(id);
  const { parts, templates } = await scanPack(pack);
  const inPack = path.relative(ws.dir, dir).split(path.sep).join("/");
  const copies = parts.filter((e) => e.to !== "pack.json" && e.to !== INSTALLED);

  // 스킬은 폴더 단위로 넣는다. skills/가 templates/.claude/skills/보다 먼저다.
  const skills = new Map<string, { entries: Entry[]; base: string; record: boolean }>();
  const skipped: string[] = [];
  for (const e of parts) {
    const [root, name] = e.to.split("/");
    if (root !== "skills" || !name || !parts.some((p) => !p.dir && p.to === `skills/${name}/SKILL.md`)) continue;
    const group = skills.get(name) ?? { entries: [], base: `skills/${name}`, record: true };
    group.entries.push(e);
    skills.set(name, group);
  }
  const files: Entry[] = [];
  for (const e of templates) {
    const m = /^(\.claude\/skills\/([^/]+))(\/|$)/i.exec(e.to);
    if (!m || (!e.dir && m[3] === "")) {
      files.push(e);
      continue;
    }
    const [, base, name] = m as unknown as [string, string, string];
    const group = skills.get(name) ?? { entries: [], base, record: false };
    if (group.record) {
      if (!e.dir) skipped.push(e.to);
      continue;
    }
    group.entries.push(e);
    skills.set(name, group);
  }

  const targets = [
    `${inPack}/pack.json`,
    `${inPack}/${INSTALLED}`,
    ...copies.map((e) => `${inPack}/${e.to}`),
    ...files.map((e) => e.to),
    ...[...skills].flatMap(([name, g]) => g.entries.map((e) => path.posix.join(skillDir(name), path.posix.relative(g.base, e.to)))),
  ];
  for (const rel of targets) await assertInside(ws, rel);

  const declared = new Set((await listSkills(ws)).map((s) => s.name));
  const others = await installedByOthers(ws, id);

  await allOrNothing(async (out) => {
    const put = async (e: Entry, rel: string, report: boolean) => {
      const to = path.join(ws.dir, rel);
      if (e.dir) {
        // 그 자리에 파일이 있으면 안의 파일을 쓸 때 실패한다.
        return out.mkdirs(to);
      }
      if (!(await lstatOrNull(to))) return out.copy(e.from, to);
      const same = await readFile(to).then(async (b) => b.equals(await readFile(e.from)), () => false);
      if (report && !same) skipped.push(rel);
    };

    for (const e of copies) await put(e, `${inPack}/${e.to}`, true);

    const installed: Record<string, string> = {};
    for (const [name, g] of skills) {
      const rel = skillDir(name);
      const hash = await treeHash(g.entries, g.base);
      const md = g.entries.find((e) => !e.dir && path.posix.relative(g.base, e.to) === "SKILL.md");
      const declaredName = md && parseSkill(await readFile(md.from, "utf8"))?.name;
      if ((await lstatOrNull(path.join(ws.dir, rel))) || (declaredName && declared.has(declaredName))) {
        const same = (await folderHash(path.join(ws.dir, rel))) === hash;
        if (!same) skipped.push(`${rel}/`);
        else if (g.record && others[name] === hash) installed[name] = hash;
        continue;
      }
      for (const e of g.entries) await put(e, path.posix.join(rel, path.posix.relative(g.base, e.to)), true);
      if (g.record) installed[name] = hash;
    }

    for (const e of files) await put(e, e.to, true);

    if (Object.keys(installed).length) await out.write(path.join(dir, INSTALLED), JSON.stringify({ skills: installed }, null, 2) + "\n");
    // 마지막에 써야 중간에 멈춘 팩이 붙은 것으로 보이지 않는다.
    await out.write(path.join(dir, "pack.json"), JSON.stringify(pack.manifest, null, 2) + "\n");
  });
  return { skipped };
}

/** 팩을 뗀다. 팩이 넣었고 내용이 그대로인 스킬만 지운다. 고친 스킬·원래 있던 스킬·템플릿으로 만든 파일은 남는다. */
export async function detachPack(ws: Workspace, id: string): Promise<void> {
  const others = await installedByOthers(ws, id);
  for (const [name, hash] of Object.entries((await readInstalled(ws, id)).skills)) {
    if (name in others) continue;
    // 링크를 거쳐 밖에 있게 됐으면 건드리지 않는다.
    if (await assertInside(ws, skillDir(name)).then(() => false, () => true)) continue;
    const dir = path.join(ws.dir, skillDir(name));
    if ((await folderHash(dir)) === hash) await rm(dir, { recursive: true });
  }
  await rm(packDir(ws, id), { recursive: true, force: true });
}

/** 워크스페이스에서 쓰던 팩을 dest(내 팩 폴더)에 저장한다. 다른 폴더에서 attachPack으로 붙일 수 있게 된다.
 *  매니페스트는 호출자가 넘긴 승인본만 쓰고, 팩 폴더들은 링크를 따라가지 않고 건너뛴다(에이전트가 만든 링크로 밖의 파일을 끌어오지 못하게). */
export async function exportPack(pack: LoadedPack, dest: string): Promise<void> {
  if (await stat(path.join(dest, "pack.json")).catch(() => null)) throw new Error(`이미 저장된 팩입니다: ${pack.manifest.id}`);
  await mkdir(dest, { recursive: true });
  for (const part of packParts(pack.manifest)) {
    const from = path.join(pack.dir, part);
    if ((await throughLink(pack.dir, part)) || !(await lstatOrNull(from))) continue;
    await cp(from, path.join(dest, part), { recursive: true, filter: async (src) => !(await lstat(src)).isSymbolicLink() });
  }
  await writeFile(path.join(dest, "pack.json"), JSON.stringify(pack.manifest, null, 2) + "\n");
}

const BLANK_DASHBOARD = `<style>body{color:var(--fg);background:var(--bg);font:14px system-ui;padding:24px}button{margin-top:12px}</style>
<h2>빈 대시보드</h2>
<p>채팅에서 이 화면에 무엇을 보여 줄지 말해 보세요. 예: "매일 할 일 목록을 표로 보여 줘"</p>
<button onclick="gaon.openChat()">채팅 열기</button>
`;

/** 이름만 정한 빈 팩을 워크스페이스에 만든다. 이후는 채팅으로 .gaon/packs/<id>/를 고쳐 채운다. */
export async function createBlankPack(ws: Workspace, id: string, name: string): Promise<PackManifest> {
  const dir = packDir(ws, id);
  if (await stat(path.join(dir, "pack.json")).catch(() => null)) throw alreadyAttached(id);
  const manifest: PackManifest = {
    id, name, description: "", onboarding: [], summary: [],
    tabs: [{ id: "dashboard", title: "대시보드", widgets: [{ type: "custom", entry: "widgets/dashboard.html", permissions: ["chat.open"] }] }],
  };
  await mkdir(path.join(dir, "widgets"), { recursive: true });
  await writeFile(path.join(dir, "widgets/dashboard.html"), BLANK_DASHBOARD);
  await writeFile(path.join(dir, "pack.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

/** 옛 단일 팩 폴더(.gaon/pack)를 .gaon/packs/<id>로 옮긴다. 이미 같은 id가 있거나 매니페스트를 못 읽으면 그대로 둔다. */
async function migrateLegacyPack(ws: Workspace): Promise<void> {
  const legacy = path.join(ws.settingsDir, "pack");
  const text = await readFile(path.join(legacy, "pack.json"), "utf8").catch(() => null);
  if (text === null) return;
  const id = (() => {
    try {
      return (JSON.parse(text) as { id?: unknown }).id;
    } catch {
      return undefined;
    }
  })();
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(id)) return;
  const dest = packDir(ws, id);
  if (await stat(dest).catch(() => null)) return;
  await mkdir(packsRoot(ws), { recursive: true });
  await rename(legacy, dest);
}

/** 붙은 팩의 id(폴더 이름) 목록. 옛 .gaon/pack은 먼저 옮긴다. pack.json이 깨진 팩도 목록에는 든다. */
export async function listPackIds(ws: Workspace): Promise<string[]> {
  await migrateLegacyPack(ws);
  const entries = await readdir(packsRoot(ws), { withFileTypes: true }).catch(() => []);
  const ids: string[] = [];
  for (const e of entries) if (e.isDirectory() && (await stat(path.join(packsRoot(ws), e.name, "pack.json")).catch(() => null))) ids.push(e.name);
  return ids.sort();
}

/** 붙은 팩이 없으면 null. pack.json이 깨졌으면 throw. */
export async function readWorkspacePack(ws: Workspace, id: string): Promise<LoadedPack | null> {
  const dir = packDir(ws, id);
  if (!(await stat(path.join(dir, "pack.json")).catch(() => null))) return null;
  return loadPack(dir);
}
