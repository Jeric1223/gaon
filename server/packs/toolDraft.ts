// 말로 만든 도구 하나를 팩에 넣는다. 에이전트는 <작업 폴더>/.gaon/drafts/<채팅>/에만 쓰고,
// 응답이 끝나면 가온이 읽어 워크스페이스의 팩에 더한다. 있던 것은 덮어쓰지 않는다.
import { lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { BRAND } from "../../shared/brand";
import type { PackManifest, Widget } from "../../shared/pack";
import { listSkills, NAME_RE, parseSkill } from "../skills/store";
import { allOrNothing, assertInside, isGuardedPath, packDir, readInstalled, readWorkspacePack, throughLink, walk, writeInstalled, type Entry, type Workspace } from "../workspace/workspace";
import { packSchema } from "./schema";
import { skillRisk } from "./skillGuard";

const TOOL_FILE = "tool.json";
const FOLDERS = ["widgets", "skills", "scripts", "docs"];

/** guard처럼 여기 없는 것은 받지 않는다. 내용은 매니페스트 스키마로 다시 본다. */
const toolSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    tabs: z.array(z.unknown()).default([]),
    mcp: z.record(z.string(), z.unknown()).optional(),
    secrets: z.array(z.string()).optional(),
    secretHelp: z.record(z.string(), z.unknown()).optional(),
    network: z.unknown().optional(),
    records: z.array(z.unknown()).optional(),
  })
  .strict();

/** 고를 때까지 옮겨 두는 자리(워크스페이스 기준). id는 parkDraft가 만든 것만 쓴다. */
export const pendingRel = (id: string) => `${BRAND.settingsDir}/pending/${id}`;

/** 채팅 id는 화면이 정한 글이라 폴더 이름으로 쓸 수 있게 바꾼다. */
export const draftRel = (chatId: string) => `${BRAND.settingsDir}/drafts/${chatId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
export const draftDir = (cwd: string, chatId: string) => path.join(cwd, draftRel(chatId));

export interface ToolDraft {
  dir: string;
  tool: z.infer<typeof toolSchema>;
  files: Entry[];
}

/** rel(draftRel·pendingRel)의 초안. since 뒤에 쓴 초안. 없거나 그전 것이면 null(저장소에 딸려 온 파일이나 실패한 턴의 것을 아무 말에나 넣지 않는다). */
export async function readDraft(cwd: string, rel: string, since = 0): Promise<ToolDraft | null> {
  const file = path.join(cwd, rel, TOOL_FILE);
  const s = await lstat(file).catch(() => null);
  if (!s || s.mtimeMs < since) return null;
  if (!s.isFile() || (await throughLink(cwd, rel))) throw new Error("도구 초안에 링크가 있어 읽지 않습니다");
  const parsed = toolSchema.safeParse(JSON.parse(await readFile(file, "utf8")));
  if (!parsed.success) throw new Error(`도구 초안이 올바르지 않습니다: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
  const dir = path.join(cwd, rel);
  const links: string[] = [];
  const all = (await walk(cwd, rel, links)).map((e) => ({ ...e, to: path.posix.relative(rel, e.to) })).filter((e) => e.to !== "" && e.to !== TOOL_FILE);
  if (links.length) throw new Error("도구 초안에 링크가 있어 읽지 않습니다");
  const files = all.filter((e) => !e.dir);
  const unknown = files.filter((e) => !FOLDERS.includes(e.to.split("/")[0]!) || !e.to.includes("/"));
  if (unknown.length) throw new Error(`도구에 넣을 수 없는 파일입니다: ${unknown.map((e) => e.to).join(", ")}`);
  return { dir, tool: parsed.data, files };
}

/** 팩을 고를 때까지 초안을 워크스페이스로 옮긴다. worktree를 지워도, 같은 채팅에서 또 만들어도 남는다. */
export async function parkDraft(ws: Workspace, draft: ToolDraft): Promise<string> {
  let n = Date.now();
  while (await exists(path.join(ws.dir, pendingRel(n.toString(36))))) n++;
  const id = n.toString(36);
  const files = [...draft.files.map((e) => e.to), TOOL_FILE];
  for (const rel of files) await assertInside(ws, `${pendingRel(id)}/${rel}`);
  await allOrNothing(async (out) => {
    for (const rel of files) await out.copy(path.join(draft.dir, rel), path.join(ws.dir, pendingRel(id), rel));
  });
  await rm(draft.dir, { recursive: true, force: true });
  return id;
}

/** 버린 초안은 다음에 다시 읽지 않는다. */
export async function discardDraft(cwd: string, chatId: string): Promise<void> {
  // 링크 너머의 파일은 건드리지 않는다.
  if (await throughLink(cwd, draftRel(chatId))) return;
  const dir = draftDir(cwd, chatId);
  await rename(path.join(dir, TOOL_FILE), path.join(dir, "tool.rejected.json")).catch(() => {});
}

/** base, base-2, base-3 … 중 쓰이지 않은 첫 이름. */
function free(base: string, taken: (name: string) => boolean, ext = ""): string {
  let name = `${base}${ext}`;
  for (let n = 2; taken(name); n++) name = `${base}-${n}${ext}`;
  return name;
}

const exists = async (p: string) => !!(await lstat(p).catch(() => null));

export interface Placed {
  packId: string;
  /** 화면이 있는 도구면 열 탭 */
  tabId?: string;
  title: string;
}

/**
 * 초안을 packId 팩에 더한다. 팩이 없으면 newName으로 만든다. 파일·탭·스킬·기록 이름이 겹치면 새 이름을 붙인다.
 * 팩 파일과 pack.json만 쓴다. 스킬은 팩이 승인된 뒤 installSkills가 .claude/skills/에 넣는다.
 */
export async function placeTool(ws: Workspace, draft: ToolDraft, packId: string, newName: string): Promise<Placed> {
  const dir = packDir(ws, packId);
  const inPack = `${BRAND.settingsDir}/packs/${packId}`;
  const current = (await readWorkspacePack(ws, packId))?.manifest;
  const base: PackManifest = current ?? { id: packId, name: newName, description: "", onboarding: [], tabs: [], summary: [] };

  // 먼저 초안만 검사한다(있는 팩의 mcp·network를 함께 써도 된다).
  const { title, ...tool } = draft.tool;
  const network = mergeNetwork(base.network, tool.network);
  const checked = packSchema.safeParse({ id: packId, name: title, description: "", onboarding: [], summary: [], ...tool, mcp: { ...base.mcp, ...tool.mcp }, ...(network === undefined ? {} : { network }) });
  if (!checked.success) throw new Error(`도구 초안이 올바르지 않습니다: ${checked.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const add = checked.data;

  for (const name of Object.keys(tool.mcp ?? {})) {
    if (base.mcp?.[name] && !isDeepStrictEqual(base.mcp[name], add.mcp![name])) throw new Error(`도구를 넣지 못했습니다: 이름이 같은 MCP(${name})가 있고 내용이 다릅니다`);
  }

  // 파일 이름 정하기. 스킬은 폴더째 이름을 바꾼다.
  const renamed = new Map<string, string>();
  const skillNames = new Map<string, string>();
  const declared = new Set((await listSkills(ws)).map((s) => s.name));
  const pending = (await readInstalled(ws, packId)).pending;
  for (const e of draft.files) {
    const segs = e.to.split("/");
    if (isGuardedPath(`.claude/skills/${e.to}`)) throw new Error(`도구에 넣을 수 없는 파일입니다: ${e.to}`);
    if (segs[0] === "skills") {
      const name = segs[1]!;
      if (segs.length < 3 || !NAME_RE.test(name) || !draft.files.some((f) => f.to === `skills/${name}/SKILL.md`)) throw new Error(`도구의 스킬은 skills/<이름>/SKILL.md 꼴이어야 합니다: ${e.to}`);
      if (path.posix.basename(e.to).toLowerCase() === "skill.md") {
        const risk = skillRisk(await readFile(e.from, "utf8"));
        if (risk) throw new Error(`도구를 넣지 못했습니다: 승인 없이 권한이나 명령이 생길 수 있는 스킬입니다: ${e.to} (${risk})`);
      }
      if (!skillNames.has(name)) {
        const taken = async (n: string) => declared.has(n) || pending.includes(n) || (await exists(path.join(dir, "skills", n))) || (await exists(path.join(ws.dir, ".claude/skills", n)));
        let next = name;
        for (let n = 2; await taken(next); n++) next = `${name}-${n}`;
        skillNames.set(name, next);
      }
      renamed.set(e.to, ["skills", skillNames.get(name)!, ...segs.slice(2)].join("/"));
    } else {
      const ext = path.posix.extname(e.to);
      const stem = e.to.slice(0, e.to.length - ext.length);
      let next = e.to;
      for (let n = 2; await exists(path.join(dir, next)); n++) next = `${stem}-${n}${ext}`;
      renamed.set(e.to, next);
    }
  }

  const point = (text: string) =>
    text.replace(/\{\{pack\}\}\/([^\s"'`)<>]+)/g, (_, rel: string) => `${inPack}/${renamed.get(rel) ?? rel}`).replaceAll("{{pack}}", inPack);
  const source = (s: string) => (renamed.has(s) ? `${inPack}/${renamed.get(s)}` : point(s));

  const widget = async (w: Widget): Promise<Widget> => {
    if (w.type === "custom") {
      const entry = w.entry.replace(/^\{\{pack\}\}\//, "");
      const next = renamed.get(entry);
      if (!next && !(await exists(path.join(dir, entry)))) throw new Error(`도구의 위젯 파일이 없습니다: ${entry}`);
      return { ...w, entry: next ?? entry };
    }
    if (w.type === "markdown" || w.type === "table" || w.type === "metric" || w.type === "chart") return { ...w, source: source(w.source) };
    if (w.type === "files") return { ...w, dir: point(w.dir) };
    return w;
  };
  const tabIds = new Set(base.tabs.map((t) => t.id));
  const tabs: PackManifest["tabs"] = [];
  for (const t of add.tabs) {
    const id = free(t.id, (x) => tabIds.has(x));
    tabIds.add(id);
    tabs.push({ ...t, id, widgets: await Promise.all(t.widgets.map(widget)) });
  }
  const recordNames = new Set((base.records ?? []).map((r) => r.name));
  const records = (add.records ?? []).map((r) => {
    const name = free(r.name, (x) => recordNames.has(x));
    recordNames.add(name);
    return { ...r, name };
  });

  const secrets = [...new Set([...(base.secrets ?? []), ...(add.secrets ?? [])])];
  const merged: PackManifest = {
    ...base,
    tabs: [...base.tabs, ...tabs],
    ...(tool.mcp ? { mcp: { ...base.mcp, ...add.mcp } } : {}),
    ...(network === undefined ? {} : { network }),
    ...(secrets.length ? { secrets, secretHelp: { ...add.secretHelp, ...base.secretHelp }, onboarding: [...new Set([...base.onboarding, "secrets" as const])] } : {}),
    ...(records.length ? { records: [...(base.records ?? []), ...records] } : {}),
  };
  const final = packSchema.safeParse(merged);
  if (!final.success) throw new Error(`도구를 넣지 못했습니다: ${final.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);

  for (const rel of ["pack.json", "installed.json", ...renamed.values()]) await assertInside(ws, `${inPack}/${rel}`);
  await allOrNothing(async (out) => {
    for (const e of draft.files) {
      const to = path.join(dir, renamed.get(e.to)!);
      const body = await readFile(e.from);
      if (!body.includes("{{pack}}") && !(e.to.startsWith("skills/") && skillNames.get(e.to.split("/")[1]!) !== e.to.split("/")[1])) {
        await out.copy(e.from, to);
        continue;
      }
      let text = point(body.toString("utf8"));
      const [root, name, file, more] = e.to.split("/");
      // 폴더 이름을 바꾼 스킬은 선언한 이름도 맞춘다.
      if (root === "skills" && file === "SKILL.md" && !more && parseSkill(text)) text = text.replace(/^name:.*$/m, `name: ${skillNames.get(name!)}`);
      await out.write(to, text);
    }
    if (skillNames.size) await writeInstalled(ws, packId, (now) => ({ ...now, pending: [...now.pending, ...skillNames.values()] }));
    const file = path.join(dir, "pack.json");
    const text = JSON.stringify(final.data, null, 2) + "\n";
    // 마지막에 써야 중간에 멈춰도 있던 팩이 그대로다.
    if (!current) return out.write(file, text);
    await rm(`${file}.tmp`, { force: true });
    await writeFile(`${file}.tmp`, text, { flag: "wx" });
    await rename(`${file}.tmp`, file);
  });
  await rm(draft.dir, { recursive: true, force: true });
  return { packId, title, ...(tabs[0] ? { tabId: tabs[0].id } : {}) };
}

function mergeNetwork(a: PackManifest["network"], b: unknown): PackManifest["network"] {
  if (b === undefined) return a;
  if (a === "any" || b === "any") return "any";
  return Array.isArray(b) ? [...new Set([...(a ?? []), ...(b as string[])])] : (b as PackManifest["network"]);
}
