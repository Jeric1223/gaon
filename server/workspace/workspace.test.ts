import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoadedPack } from "../../shared/pack";
import { attachPack, createBlankPack, createWorkspace, detachPack, exportPack, listPackIds, openWorkspace, readWorkspacePack } from "./workspace";

let tmp: string;
let pack: LoadedPack;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "ws-"));
  const packDir = path.join(tmp, "pack");
  await mkdir(path.join(packDir, "templates", "sub"), { recursive: true });
  await writeFile(path.join(packDir, "templates", "goals.md"), "# goals\n");
  await writeFile(path.join(packDir, "templates", "sub", "a.md"), "a\n");
  pack = {
    dir: packDir,
    manifest: { id: "demo", name: "Demo", description: "", onboarding: [], tabs: [], summary: [] },
  };
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

async function snapshot(dir: string) {
  const out: Record<string, number> = {};
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) {
      const p = path.join(e.parentPath, e.name);
      out[p] = (await stat(p)).mtimeMs;
    }
  }
  return out;
}

test("openWorkspace는 폴더에 아무것도 쓰지 않는다", async () => {
  const dir = path.join(tmp, "existing");
  await mkdir(dir);
  await writeFile(path.join(dir, "portfolio.md"), "p");
  const before = await snapshot(dir);
  const ws = await openWorkspace(dir, pack);
  await ws.readFile("portfolio.md");
  await ws.stat("portfolio.md");
  expect(await snapshot(dir)).toEqual(before);
  expect(await readdir(dir)).toEqual(["portfolio.md"]);
});

test("createWorkspace는 templates를 복사한다", async () => {
  const dir = path.join(tmp, "new");
  const ws = await createWorkspace(dir, pack);
  expect(await ws.readFile("goals.md")).toBe("# goals\n");
  expect(await readFile(path.join(dir, "sub", "a.md"), "utf8")).toBe("a\n");
});

test("비어 있지 않은 폴더에는 생성 거부", async () => {
  const dir = path.join(tmp, "full");
  await mkdir(dir);
  await writeFile(path.join(dir, "x"), "x");
  await expect(createWorkspace(dir, pack)).rejects.toThrow(/비어 있지/);
});

test("readFile은 workspace 밖 경로를 거부한다", async () => {
  const dir = path.join(tmp, "ws1");
  await mkdir(dir);
  await writeFile(path.join(tmp, "secret.txt"), "s");
  const ws = await openWorkspace(dir, pack);
  await expect(ws.readFile("../secret.txt")).rejects.toThrow();
  await expect(ws.readFile(path.join(tmp, "secret.txt"))).rejects.toThrow();
});

test("stat은 없는 파일에 null", async () => {
  const dir = path.join(tmp, "ws2");
  await mkdir(dir);
  const ws = await openWorkspace(dir, pack);
  expect(await ws.stat("nope.md")).toBeNull();
});

test("openWorkspace는 파일 경로를 폴더가 아니라고 거부한다", async () => {
  const f = path.join(tmp, "a-file.txt");
  await writeFile(f, "x");
  await expect(openWorkspace(f)).rejects.toThrow("폴더가 아닙니다");
});

test("openWorkspace는 ~ 로 시작하는 경로를 홈 폴더로 푼다", async () => {
  const ws = await openWorkspace("~");
  expect(ws.dir).toBe(await (await import("node:fs/promises")).realpath((await import("node:os")).homedir()));
});

test("attachPack은 매니페스트와 widgets/를 .gaon/packs/<id>/에 두고 readWorkspacePack이 그것을 읽는다", async () => {
  await mkdir(path.join(pack.dir, "widgets"), { recursive: true });
  await writeFile(path.join(pack.dir, "widgets", "w.html"), "<p>w</p>");
  const dir = path.join(tmp, "w");
  await mkdir(dir);
  const ws = await openWorkspace(dir);
  expect(await readWorkspacePack(ws, "demo")).toBeNull();
  expect(await listPackIds(ws)).toEqual([]);
  await attachPack(ws, pack);
  const loaded = await readWorkspacePack(ws, "demo");
  expect(loaded?.manifest.id).toBe("demo");
  expect(loaded?.dir).toBe(path.join(ws.settingsDir, "packs", "demo"));
  expect(await readFile(path.join(ws.settingsDir, "packs", "demo", "widgets", "w.html"), "utf8")).toBe("<p>w</p>");
  // 템플릿은 프로젝트 폴더에 놓고, 저장(export)할 수 있게 팩 사본에도 둔다.
  expect((await readdir(path.join(ws.settingsDir, "packs", "demo"))).sort()).toEqual(["pack.json", "templates", "widgets"]);
  expect(await readFile(path.join(ws.settingsDir, "packs", "demo", "templates", "sub", "a.md"), "utf8")).toBe("a\n");
  expect(await readFile(path.join(dir, "goals.md"), "utf8")).toBe("# goals\n");
});

test("같은 id의 팩이 이미 붙어 있으면 attachPack은 거부(사용자가 고친 팩을 덮어쓰지 않는다)", async () => {
  const dir = path.join(tmp, "w");
  await mkdir(dir);
  const ws = await openWorkspace(dir);
  await attachPack(ws, pack);
  await expect(attachPack(ws, pack)).rejects.toThrow("이미 붙어");
});

test("exportPack은 매니페스트와 팩 폴더만 복사하고 링크는 따라가지 않으며, 이미 있으면 거부한다", async () => {
  await mkdir(path.join(pack.dir, "widgets"), { recursive: true });
  await writeFile(path.join(pack.dir, "widgets", "w.html"), "<p>w</p>");
  await writeFile(path.join(tmp, "secret.txt"), "비밀");
  await symlink(path.join(tmp, "secret.txt"), path.join(pack.dir, "widgets", "leak.html"));
  await writeFile(path.join(pack.dir, "notes.md"), "복사 대상 아님");
  const dest = path.join(tmp, "user-packs", "demo");
  await exportPack(pack, dest);
  expect(JSON.parse(await readFile(path.join(dest, "pack.json"), "utf8")).id).toBe("demo");
  expect((await readdir(dest)).sort()).toEqual(["pack.json", "templates", "widgets"]);
  expect(await readdir(path.join(dest, "widgets"))).toEqual(["w.html"]);
  await expect(exportPack(pack, dest)).rejects.toThrow("이미");
});

test("한 워크스페이스에 팩 여러 개를 붙이고 id 목록으로 읽는다", async () => {
  const dir = path.join(tmp, "w");
  await mkdir(dir);
  const ws = await openWorkspace(dir);
  await attachPack(ws, pack);
  await createBlankPack(ws, "my-1", "빈 팩");
  expect((await listPackIds(ws)).sort()).toEqual(["demo", "my-1"]);
  expect((await readWorkspacePack(ws, "my-1"))?.manifest.name).toBe("빈 팩");
  await expect(createBlankPack(ws, "my-1", "또")).rejects.toThrow("이미 붙어");
});

test("옛 .gaon/pack/은 처음 읽을 때 .gaon/packs/<id>/로 옮긴다", async () => {
  const dir = path.join(tmp, "w");
  await mkdir(path.join(dir, ".gaon", "pack", "widgets"), { recursive: true });
  await writeFile(path.join(dir, ".gaon", "pack", "pack.json"), JSON.stringify(pack.manifest));
  await writeFile(path.join(dir, ".gaon", "pack", "widgets", "w.html"), "<p>w</p>");
  const ws = await openWorkspace(dir);
  expect(await listPackIds(ws)).toEqual(["demo"]);
  expect(await readFile(path.join(dir, ".gaon", "packs", "demo", "widgets", "w.html"), "utf8")).toBe("<p>w</p>");
  expect(await stat(path.join(dir, ".gaon", "pack")).catch(() => null)).toBeNull();
  expect(await listPackIds(ws)).toEqual(["demo"]);
});

test("깨진 팩 하나가 다른 팩 목록을 막지 않는다", async () => {
  const dir = path.join(tmp, "w");
  await mkdir(dir);
  const ws = await openWorkspace(dir);
  await attachPack(ws, pack);
  await mkdir(path.join(ws.settingsDir, "packs", "bad"), { recursive: true });
  await writeFile(path.join(ws.settingsDir, "packs", "bad", "pack.json"), "{");
  expect((await listPackIds(ws)).sort()).toEqual(["bad", "demo"]);
  await expect(readWorkspacePack(ws, "bad")).rejects.toThrow();
  expect((await readWorkspacePack(ws, "demo"))?.manifest.id).toBe("demo");
});

test("templates 폴더가 없는 팩으로도 새 워크스페이스를 만든다", async () => {
  await rm(path.join(pack.dir, "templates"), { recursive: true });
  const dir = path.join(tmp, "new");
  const ws = await createWorkspace(dir, pack);
  expect(ws.dir).toBe(dir);
  expect(await readdir(dir)).toEqual([]);
});

// --- 팩 세트 복사·떼기 ---
async function put(root: string, rel: string, text: string) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), text);
}
const read = (root: string, rel: string) => readFile(path.join(root, rel), "utf8");
const exists = async (p: string) => !!(await stat(p).catch(() => null));
const skill = (name: string, body = "본문") => `---\nname: ${name}\ndescription: d\n---\n\n${body}\n`;
async function project(files: Record<string, string> = {}) {
  const dir = path.join(tmp, "project");
  await mkdir(dir, { recursive: true });
  for (const [rel, text] of Object.entries(files)) await put(dir, rel, text);
  return openWorkspace(dir);
}
/** 폴더의 모든 파일과 내용. */
async function contents(dir: string) {
  const out: Record<string, string> = {};
  for (const p of Object.keys(await snapshot(dir))) out[path.relative(dir, p)] = await readFile(p, "utf8");
  return out;
}
async function fullPack() {
  await put(pack.dir, "skills/review/SKILL.md", skill("review"));
  await put(pack.dir, "skills/review/ref/a.md", "ref");
  await put(pack.dir, "scripts/run.sh", "echo hi");
  await put(pack.dir, "docs/guide.md", "guide");
}

test("붙이기와 저장은 widgets·skills·scripts·docs·templates를 모두 옮기고, 저장본을 다른 폴더에 다시 붙일 수 있다", async () => {
  await fullPack();
  await put(pack.dir, "widgets/w.html", "<p>w</p>");
  const ws = await project();
  expect(await attachPack(ws, pack)).toEqual({ skipped: [] });
  expect(await read(ws.dir, ".claude/skills/review/SKILL.md")).toBe(skill("review"));
  expect(await read(ws.dir, ".claude/skills/review/ref/a.md")).toBe("ref");
  expect(await read(ws.dir, "goals.md")).toBe("# goals\n");
  // 스크립트와 문서는 팩 사본에만 둔다.
  expect(await exists(path.join(ws.dir, "scripts"))).toBe(false);
  expect(await exists(path.join(ws.dir, "docs"))).toBe(false);
  const dest = path.join(tmp, "user-packs", "demo");
  await exportPack((await readWorkspacePack(ws, "demo"))!, dest);
  expect((await readdir(dest)).sort()).toEqual(["docs", "pack.json", "scripts", "skills", "templates", "widgets"]);
  const other = path.join(tmp, "other");
  await mkdir(other);
  const ws2 = await openWorkspace(other);
  await attachPack(ws2, { dir: dest, manifest: pack.manifest });
  expect(await read(other, ".claude/skills/review/SKILL.md")).toBe(skill("review"));
  expect(await read(other, "sub/a.md")).toBe("a\n");
});

test("있는 파일과 스킬은 덮어쓰지 않고 알리며, 떼어도 원래 파일이 그대로다", async () => {
  await fullPack();
  await put(pack.dir, "skills/mine/SKILL.md", skill("mine", "팩의 것"));
  await put(pack.dir, "skills/mine/extra.md", "팩의 것");
  const ws = await project({ "goals.md": "내 목표", ".claude/skills/mine/SKILL.md": skill("mine", "내 것") });
  const before = await contents(ws.dir);
  expect(await attachPack(ws, pack)).toEqual({ skipped: [".claude/skills/mine/", "goals.md"] });
  expect(await exists(path.join(ws.dir, ".claude/skills/mine/extra.md"))).toBe(false);
  await detachPack(ws, "demo");
  // 템플릿으로 만든 파일은 남는다.
  expect(await contents(ws.dir)).toEqual({ ...before, "sub/a.md": "a\n" });
  expect(await exists(path.join(ws.dir, ".claude/skills/review"))).toBe(false);
});

test("이름이 같은 스킬이 다른 폴더에 있어도 그 스킬은 넣지 않는다", async () => {
  await fullPack();
  const ws = await project({ ".claude/skills/old/SKILL.md": skill("review", "내 것") });
  expect((await attachPack(ws, pack)).skipped).toEqual([".claude/skills/review/"]);
  expect(await exists(path.join(ws.dir, ".claude/skills/review"))).toBe(false);
});

test("뗄 때 사용자가 고친 스킬, 파일을 더한 스킬, 원래 있던 같은 내용의 스킬은 남긴다", async () => {
  for (const n of ["edited", "added", "had", "clean"]) await put(pack.dir, `skills/${n}/SKILL.md`, skill(n));
  const ws = await project({ ".claude/skills/had/SKILL.md": skill("had") });
  expect((await attachPack(ws, pack)).skipped).toEqual([]);
  await put(ws.dir, ".claude/skills/edited/SKILL.md", skill("edited", "내가 고침"));
  await put(ws.dir, ".claude/skills/added/note.md", "내 메모");
  await detachPack(ws, "demo");
  expect((await readdir(path.join(ws.dir, ".claude/skills"))).sort()).toEqual(["added", "edited", "had"]);
  expect(await read(ws.dir, ".claude/skills/edited/SKILL.md")).toBe(skill("edited", "내가 고침"));
  expect(await read(ws.dir, ".claude/skills/added/note.md")).toBe("내 메모");
});

test("두 팩이 같은 스킬을 넣었으면 마지막 팩을 뗄 때 지운다", async () => {
  await put(pack.dir, "skills/review/SKILL.md", skill("review"));
  const second = { dir: pack.dir, manifest: { ...pack.manifest, id: "demo2" } };
  const ws = await project();
  await attachPack(ws, pack);
  await attachPack(ws, second);
  await detachPack(ws, "demo");
  expect(await exists(path.join(ws.dir, ".claude/skills/review/SKILL.md"))).toBe(true);
  await detachPack(ws, "demo2");
  expect(await exists(path.join(ws.dir, ".claude/skills/review"))).toBe(false);
});

test("붙이다 실패하면 이번에 만든 파일만 되돌리고 팩이 안 붙은 상태다", async () => {
  await fullPack();
  // sub는 폴더여야 하는데 파일이 있어, 스킬과 goals.md를 쓴 뒤에 실패한다.
  const ws = await project({ sub: "파일", "keep.md": "keep", ".claude/skills/mine/SKILL.md": skill("mine") });
  const before = await contents(ws.dir);
  await expect(attachPack(ws, pack)).rejects.toThrow();
  expect(await contents(ws.dir)).toEqual(before);
  expect((await readdir(ws.dir)).sort()).toEqual([".claude", "keep.md", "sub"]);
  expect(await readdir(path.join(ws.dir, ".claude/skills"))).toEqual(["mine"]);
  expect(await listPackIds(ws)).toEqual([]);
});

for (const rel of ["widgets/x.html", "skills/review/leak.md", "scripts/x.sh", "docs/x.md", "templates/x.md"]) {
  test(`링크로 팩 밖을 읽으려는 팩은 거부하고 아무것도 쓰지 않는다: ${rel}`, async () => {
    await fullPack();
    await put(tmp, "secret.txt", "비밀");
    await mkdir(path.dirname(path.join(pack.dir, rel)), { recursive: true });
    await symlink(path.join(tmp, "secret.txt"), path.join(pack.dir, rel));
    const ws = await project();
    await expect(attachPack(ws, pack)).rejects.toThrow("링크");
    expect(await readdir(ws.dir)).toEqual([]);
    await expect(createWorkspace(path.join(tmp, "new"), pack)).rejects.toThrow("링크");
    expect(await exists(path.join(tmp, "new"))).toBe(false);
  });
}

for (const [at, linked] of [[".claude", ".claude"], ["sub", "sub"], [".gaon", ".gaon"], ["goals.md", "goals.md"]] as const) {
  test(`쓰는 곳이 링크를 거쳐 워크스페이스 밖이면 거부한다: ${at}`, async () => {
    await fullPack();
    const outside = path.join(tmp, "outside");
    await mkdir(outside);
    const ws = await project();
    // goals.md는 없는 곳을 가리키는 링크(따라 쓰면 밖에 파일이 생긴다)
    await symlink(at === "goals.md" ? path.join(outside, "made.md") : outside, path.join(ws.dir, linked));
    await expect(attachPack(ws, pack)).rejects.toThrow("밖");
    expect(await readdir(outside)).toEqual([]);
    expect(await readdir(ws.dir)).toEqual([linked]);
  });
}

test("뗄 때 .claude가 밖을 가리키는 링크로 바뀌었으면 밖의 스킬을 지우지 않는다", async () => {
  await fullPack();
  const ws = await project();
  await attachPack(ws, pack);
  const outside = path.join(tmp, "outside");
  await rename(path.join(ws.dir, ".claude"), outside);
  await symlink(outside, path.join(ws.dir, ".claude"));
  await detachPack(ws, "demo");
  expect(await exists(path.join(outside, "skills/review/SKILL.md"))).toBe(true);
});

for (const rel of [".claude/settings.json", ".Claude/hooks/x.sh", ".mcp.json", ".gaon/packs/evil/pack.json", "a/.git/config", ".codex/config.toml"]) {
  test(`템플릿이 설정 파일을 넣으려는 팩은 거부한다: ${rel}`, async () => {
    await put(pack.dir, `templates/${rel}`, "x");
    const ws = await project();
    await expect(attachPack(ws, pack)).rejects.toThrow("설정 파일");
    expect(await readdir(ws.dir)).toEqual([]);
  });
}

test("onboarding·summary가 빈 팩은 붙인 뒤 그대로 열린다", async () => {
  await rm(path.join(pack.dir, "templates"), { recursive: true });
  const ws = await project();
  await attachPack(ws, pack);
  expect((await readWorkspacePack(ws, "demo"))?.manifest).toMatchObject({ onboarding: [], summary: [] });
  await detachPack(ws, "demo");
  expect(await listPackIds(ws)).toEqual([]);
});
