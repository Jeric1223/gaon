// 붙은 팩들에서 고른 화면·스킬·스크립트·문서를 새 내 팩 하나로 묶는다. 원본은 읽기만 한다.
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile, mkdtemp } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BRAND } from "../../shared/brand";
import type { LoadedPack, PackManifest, PackMcp, PackRecord, Widget } from "../../shared/pack";
import type { BundleItem, BundlePreview } from "../../shared/protocol";
import { folderHash, isGuardedPath, readInstalled, throughLink, walk, type Entry, type Workspace } from "../workspace/workspace";
import { isSafeRelPath, packSchema } from "./schema";
import { skillRisk } from "./skillGuard";

const FOLDERS = ["widgets", "skills", "scripts", "docs"];
const TEMPLATE_SKILLS = "templates/.claude/skills";

interface Listed {
  item: BundleItem;
  pack: LoadedPack;
  /** 화면은 탭 id, 스킬은 이름, 스크립트·문서는 팩 기준 경로 */
  ref: string;
}

/** 팩 기준 rel 아래의 폴더와 파일. 링크가 있으면 throw. */
async function entries(ws: Workspace, pack: LoadedPack, rel: string): Promise<Entry[]> {
  const inWs = path.relative(ws.dir, pack.dir).split(path.sep).join("/");
  const links: string[] = [];
  const out = (await throughLink(ws.dir, inWs)) ? (links.push(inWs), []) : await walk(pack.dir, rel, links);
  if (links.length) throw new Error(`팩에 링크가 있어 묶을 수 없습니다: ${pack.manifest.name} ${links.join(", ")}`);
  return out;
}

const names = (list: Entry[], root: string) => [...new Set(list.filter((e) => !e.dir && e.to.startsWith(`${root}/`) && e.to.slice(root.length + 1).endsWith("/SKILL.md")).map((e) => e.to.slice(root.length + 1).split("/")[0]!))];

async function list(ws: Workspace, sources: LoadedPack[]): Promise<Listed[]> {
  const out: Listed[] = [];
  for (const pack of sources) {
    const add = (kind: BundleItem["kind"], ref: string, name: string) => out.push({ pack, ref, item: { id: `${kind}:${pack.manifest.id}:${ref}`, kind, name, pack: pack.manifest.name } });
    // 채팅만 있는 화면은 어느 팩에나 있는 것이라 도구로 치지 않는다.
    for (const t of pack.manifest.tabs) if (t.widgets.some((w) => w.type !== "chat")) add("screen", t.id, t.title);
    const skills = new Set([...names(await entries(ws, pack, "skills"), "skills"), ...names(await entries(ws, pack, TEMPLATE_SKILLS), TEMPLATE_SKILLS)]);
    for (const s of [...skills].sort()) add("skill", s, s);
    for (const [kind, root] of [["script", "scripts"], ["doc", "docs"]] as const) {
      for (const e of await entries(ws, pack, root)) if (!e.dir && e.to !== root) add(kind, e.to, e.to.slice(root.length + 1));
    }
  }
  return out;
}

export async function listItems(ws: Workspace, sources: LoadedPack[]): Promise<BundleItem[]> {
  return (await list(ws, sources)).map((l) => l.item);
}

interface BundleFile {
  body: Buffer;
  mode: number;
  /** 고치기 전 내용의 지문 */
  hash: string;
}

export interface Bundle {
  manifest: PackManifest;
  files: Map<string, BundleFile>;
  preview: BundlePreview;
}

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/**
 * 고른 것과 그것이 가리키는 팩 파일, 화면에 필요한 선언만 모은다. 디스크에는 쓰지 않는다.
 * 합칠 수 없는 것(내용이 다른 같은 이름, 다른 guard)은 이유를 담아 throw.
 */
export async function buildBundle(ws: Workspace, sources: LoadedPack[], picks: string[], id: string, name: string): Promise<Bundle> {
  const listed = await list(ws, sources);
  const chosen = picks.map((p) => {
    const found = listed.find((l) => l.item.id === p);
    if (!found) throw new Error(`묶을 수 없는 도구입니다: ${p}`);
    return found;
  });
  if (!chosen.length) throw new Error("묶을 도구를 하나 이상 고르세요");

  const byId = new Map(sources.map((p) => [p.manifest.id, p]));
  const inBundle = `${BRAND.settingsDir}/packs/${id}`;
  const refs = new RegExp(`${BRAND.settingsDir.replace(".", "\\.")}/packs/(${[...byId.keys()].join("|")})/([^\\s"'\`)<>\\\\]*)`, "g");
  const files = new Map<string, BundleFile>();
  const notices = new Set<string>();
  const texts: { pack: LoadedPack; to: string; text: string }[] = [];
  const queue: { pack: LoadedPack; rel: string }[] = [];

  const addFile = async (pack: LoadedPack, from: string, to: string) => {
    if (isGuardedPath(to.startsWith("skills/") ? `.claude/${to}` : to)) throw new Error(`설정 파일은 묶을 수 없습니다: ${to}`);
    const raw = await readFile(from);
    if (path.posix.basename(to).toLowerCase() === "skill.md") {
      const risk = skillRisk(raw.toString("utf8"));
      if (risk) throw new Error(`승인 없이 권한이나 명령이 생길 수 있는 스킬이라 묶을 수 없습니다: ${to} (${risk})`);
    }
    let body = raw;
    if (!raw.includes(0)) {
      const text = raw.toString("utf8");
      texts.push({ pack, to, text });
      const found = [...text.matchAll(refs)];
      for (const m of found) queue.push({ pack: byId.get(m[1]!)!, rel: m[2]!.replace(/[.,:;!?/]+$/, "") });
      if (found.length) body = Buffer.from(text.replace(refs, (_, _id, rest: string) => `${inBundle}/${rest}`));
    }
    const had = files.get(to);
    if (had && !had.body.equals(body)) throw new Error(`이름이 같은 파일의 내용이 서로 달라 합칠 수 없습니다: ${to}`);
    files.set(to, { body, mode: (await lstat(from)).mode & 0o777, hash: sha(raw) });
  };

  const seenSkills = new Set<string>();
  const addSkill = async (pack: LoadedPack, skill: string) => {
    const key = `${pack.manifest.id}/${skill}`;
    if (seenSkills.has(key)) return;
    seenSkills.add(key);
    let base = `skills/${skill}`;
    let own = await entries(ws, pack, base);
    const template = !own.length;
    if (template) own = await entries(ws, pack, (base = `${TEMPLATE_SKILLS}/${skill}`));
    let root = pack.dir;
    // 프로젝트에서 고친 스킬은 고친 내용을 담는다.
    const hash = (await readInstalled(ws, pack.manifest.id)).skills[skill];
    const installed = `.claude/skills/${skill}`;
    const now = await folderHash(path.join(ws.dir, installed));
    if (hash && now && now !== hash) {
      const links: string[] = [];
      own = await walk(ws.dir, installed, links);
      if (links.length) throw new Error(`스킬에 링크가 있어 묶을 수 없습니다: ${links.join(", ")}`);
      root = ws.dir;
      base = installed;
    } else if (template && (await lstat(path.join(ws.dir, installed, "SKILL.md")).catch(() => null))) {
      const same = await readFile(path.join(ws.dir, installed, "SKILL.md")).then(async (b) => b.equals(await readFile(path.join(pack.dir, base, "SKILL.md"))), () => false);
      if (!same) notices.add(`스킬 ${skill}: 프로젝트에서 고친 내용은 담기지 않고 팩에 있던 내용이 담깁니다`);
    }
    for (const e of own) if (!e.dir) await addFile(pack, path.join(root, e.to), path.posix.join("skills", skill, path.posix.relative(base, e.to)));
  };

  /** 팩 기준 rel(파일이나 폴더)을 담는다. 담은 자리를 돌려주고, 담을 것이 없으면 undefined. */
  const addRel = async (pack: LoadedPack, rel: string): Promise<string | undefined> => {
    const norm = path.posix.normalize(rel || ".").replace(/\/$/, "");
    if (norm === "." || !isSafeRelPath(norm) || norm === "pack.json" || norm === "installed.json") return undefined;
    const skill = /^(?:templates\/\.claude\/)?skills\/([^/]+)/.exec(norm)?.[1];
    if (skill) {
      await addSkill(pack, skill);
      return norm.replace(/^templates\/\.claude\//, "");
    }
    // 붙일 때 옮기는 폴더 밖의 파일은 widgets/ 아래로 옮겨야 따라간다.
    const to = FOLDERS.includes(norm.split("/")[0]!) ? norm : `widgets/${norm}`;
    const found = (await entries(ws, pack, norm)).filter((e) => !e.dir);
    for (const e of found) await addFile(pack, path.join(pack.dir, e.to), to + e.to.slice(norm.length));
    return found.length ? to : undefined;
  };

  const tabs: PackManifest["tabs"] = [];
  const servers = new Map<string, { server: PackMcp; pack: LoadedPack }>();
  const useServer = (pack: LoadedPack, server: string) => {
    const config = pack.manifest.mcp![server]!;
    const had = servers.get(server);
    if (had && !isDeepStrictEqual(had.server, config)) throw new Error(`이름이 같은 MCP(${server})의 내용이 서로 달라 합칠 수 없습니다`);
    if (!had) servers.set(server, { server: config, pack });
  };
  const useTool = (pack: LoadedPack, tool: string) => {
    for (const [server, config] of Object.entries(pack.manifest.mcp ?? {})) if (Object.hasOwn(config.tools, tool)) useServer(pack, server);
  };
  const network = new Set<string>();
  let anyNetwork = false;
  const useNetwork = (value: PackManifest["network"]) => {
    if (value === "any") anyNetwork = true;
    else for (const o of value ?? []) network.add(o);
  };
  const records = new Map<string, PackRecord>();
  const useRecord = (pack: LoadedPack, record: PackRecord) => {
    const had = records.get(record.name);
    if (had && !isDeepStrictEqual(had, record)) throw new Error(`이름이 같은 기록(${record.name})의 내용이 서로 달라 합칠 수 없습니다`);
    records.set(record.name, record);
    useTool(pack, record.tool);
  };
  const outside = (what: string) => notices.add(`프로젝트 파일 ${what}은(는) 함께 가지 않습니다`);
  const reads = (pack: LoadedPack, text: string) => {
    for (const r of pack.manifest.records ?? []) if (text.includes(`${BRAND.settingsDir}/records/${r.name}.csv`)) useRecord(pack, r);
  };

  const widget = async (pack: LoadedPack, w: Widget): Promise<Widget> => {
    const own = new RegExp(`^${BRAND.settingsDir.replace(".", "\\.")}/packs/([^/]+)/(.+)$`);
    /** source·dir은 프로젝트 기준 경로다. 팩 안을 가리키면 함께 담고 새 id로 바꾼다. */
    const source = async (p: string) => {
      const m = own.exec(p.split("#")[0]!);
      const from = m && byId.get(m[1]!);
      if (!from) {
        reads(pack, p);
        if (!p.startsWith(`${BRAND.settingsDir}/records/`)) outside(p);
        return p;
      }
      const to = await addRel(from, m[2]!);
      if (!to) notices.add(`팩 파일 ${p}이(가) 없어 함께 가지 않습니다`);
      return `${inBundle}/${to ?? m[2]}${p.includes("#") ? p.slice(p.indexOf("#")) : ""}`;
    };
    if (w.type === "custom") {
      const entry = await addRel(pack, w.entry);
      if (!entry) throw new Error(`위젯 파일이 없습니다: ${pack.manifest.name} ${w.entry}`);
      reads(pack, (await readFile(path.join(pack.dir, w.entry), "utf8")));
      useNetwork(pack.manifest.network);
      if (w.permissions.includes("tool.read")) for (const t of w.tools ?? []) useTool(pack, t);
      return { ...w, entry };
    }
    if (w.type === "browser") {
      useNetwork([new URL(w.url).origin]);
      return w;
    }
    // 승인 화면은 그 팩의 주문이 나오는 곳이라 MCP를 모두 가져간다.
    if (w.type === "approvals") for (const server of Object.keys(pack.manifest.mcp ?? {})) useServer(pack, server);
    if (w.type === "markdown" || w.type === "table" || w.type === "metric" || w.type === "chart") return { ...w, source: await source(w.source) };
    if (w.type === "files") return { ...w, dir: await source(w.dir) };
    return w;
  };

  const tabIds = new Set<string>();
  for (const c of chosen) {
    if (c.item.kind === "skill") await addSkill(c.pack, c.ref);
    else if (c.item.kind !== "screen") await addRel(c.pack, c.ref);
    else {
      const t = c.pack.manifest.tabs.find((x) => x.id === c.ref)!;
      let tabId = t.id;
      for (let n = 2; tabIds.has(tabId); n++) tabId = `${t.id}-${n}`;
      tabIds.add(tabId);
      const widgets: Widget[] = [];
      for (const w of t.widgets) widgets.push(await widget(c.pack, w));
      tabs.push({ ...t, id: tabId, widgets });
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const { pack, rel } = queue[i]!;
    // 빈 rel은 팩 폴더 자체를 가리킨 말이라 새 id로만 바꾼다.
    if (rel && !(await addRel(pack, rel))) notices.add(`팩 파일 ${rel}이(가) 없어 함께 가지 않습니다`);
  }

  // commit 도구를 가져오는 팩들의 guard가 다르면, 한쪽이 느슨해지므로 합치지 않는다.
  const commit = [...servers.values()].filter((s) => Object.values(s.server.tools).includes("commit"));
  const guards = new Set((commit.length ? commit : [...servers.values()]).map((s) => s.pack.manifest.guard));
  if (guards.size > 1) throw new Error("guard(commit 도구 검사)가 서로 다른 팩의 MCP는 합칠 수 없습니다");
  const [guard] = guards;
  if (guard) outside("automation/rules.json(commit 한도)");
  const toolNames = [...servers.values()].flatMap((s) => Object.keys(s.server.tools));
  const twice = toolNames.find((t, i) => toolNames.indexOf(t) !== i);
  if (twice) throw new Error(`서로 다른 MCP에 같은 이름의 도구(${twice})가 있어 합칠 수 없습니다`);

  const secrets = new Set<string>();
  const secretHelp: NonNullable<PackManifest["secretHelp"]> = {};
  for (const { server, pack } of servers.values()) {
    for (const s of server.env ?? []) {
      if (!pack.manifest.secrets?.includes(s)) continue;
      secrets.add(s);
      const help = pack.manifest.secretHelp?.[s];
      if (help) secretHelp[s] ??= help;
    }
  }

  // 고른 스킬이 쓰던 MCP는 담지 않는다(화면에 필요한 것만 담는다).
  for (const c of chosen) {
    if (c.item.kind !== "skill") continue;
    const missing = Object.keys(c.pack.manifest.mcp ?? {}).filter((s) => !servers.has(s));
    if (missing.length) notices.add(`스킬 ${c.ref}: ${c.pack.manifest.name}의 MCP(${missing.join(", ")})는 담기지 않습니다`);
  }

  // 글에 적힌 프로젝트 파일 읽기.
  const inProject = async (rel: string) => isSafeRelPath(rel) && !!(await lstat(path.join(ws.dir, rel)).catch(() => null))?.isFile();
  for (const { to, text } of texts) {
    if (to.startsWith("widgets/")) {
      for (const m of text.matchAll(/gaon\.(?:read|csv)\(\s*["'`]([^"'`$]+)["'`]/g)) {
        if (!m[1]!.startsWith(`${BRAND.settingsDir}/packs/`) && !m[1]!.startsWith(`${BRAND.settingsDir}/records/`)) outside(m[1]!);
      }
    } else if (to.startsWith("skills/")) {
      for (const m of text.matchAll(/`([^`\s]+)`/g)) {
        if (!m[1]!.startsWith(`${BRAND.settingsDir}/`) && !m[1]!.startsWith(".claude/") && (await inProject(m[1]!))) outside(m[1]!);
      }
    }
  }

  const manifest: PackManifest = {
    id, name, description: "", summary: [],
    onboarding: secrets.size ? ["secrets"] : [],
    tabs,
    ...(servers.size ? { mcp: Object.fromEntries([...servers].map(([k, v]) => [k, v.server])) } : {}),
    ...(secrets.size ? { secrets: [...secrets], secretHelp } : {}),
    ...(anyNetwork ? { network: "any" as const } : network.size ? { network: [...network].sort() } : {}),
    ...(guard ? { guard } : {}),
    ...(records.size ? { records: [...records.values()] } : {}),
  };
  const checked = packSchema.safeParse(manifest);
  if (!checked.success) throw new Error(`묶을 수 없습니다: ${checked.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);

  const all = [...servers.values()].map((s) => s.server);
  const sorted = [...files].sort(([a], [b]) => a.localeCompare(b));
  return {
    manifest,
    files,
    preview: {
      ...(manifest.network === undefined ? {} : { network: manifest.network }),
      commands: [...new Set(all.map((s) => [s.command, ...s.args].join(" ")))],
      commitTools: [...new Set(all.flatMap((s) => Object.entries(s.tools).filter(([, g]) => g === "commit").map(([t]) => t)))],
      scripts: sorted.map(([p]) => p).filter((p) => p.startsWith("scripts/") || (p.startsWith("skills/") && !p.endsWith(".md"))),
      notices: [...notices],
      // id를 뺀 지문: 미리 본 것과 저장하는 것이 같은지 본다.
      fingerprint: sha(JSON.stringify([manifest, sorted.map(([p, f]) => [p, f.hash, f.mode])]).replaceAll(id, "")),
    },
  };
}

/** root/<id>에 저장한다. pack.json을 맨 끝에 써서, 중간에 멈춘 팩은 목록에 들지 않는다. 실패하면 남기지 않는다. */
export async function writeBundle(root: string, bundle: Bundle): Promise<string> {
  const dest = path.join(root, bundle.manifest.id);
  if (await lstat(dest).catch(() => null)) throw new Error(`이미 저장된 팩입니다: ${bundle.manifest.id}`);
  await mkdir(root, { recursive: true });
  let at = await mkdtemp(path.join(root, ".bundle-"));
  try {
    for (const [rel, file] of bundle.files) {
      await mkdir(path.dirname(path.join(at, rel)), { recursive: true });
      await writeFile(path.join(at, rel), file.body, { flag: "wx", mode: file.mode });
    }
    await rename(at, dest);
    at = dest;
    await writeFile(path.join(dest, "pack.json"), JSON.stringify(bundle.manifest, null, 2) + "\n", { flag: "wx" });
    return dest;
  } catch (e) {
    await rm(at, { recursive: true, force: true });
    throw e;
  }
}
