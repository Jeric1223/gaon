import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoadedPack } from "../../shared/pack";
import { attachPack, createWorkspace, openWorkspace, readWorkspacePack } from "./workspace";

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

test("attachPack은 매니페스트와 widgets/를 .gaon/pack/에 두고 readWorkspacePack이 그것을 읽는다", async () => {
  await mkdir(path.join(pack.dir, "widgets"), { recursive: true });
  await writeFile(path.join(pack.dir, "widgets", "w.html"), "<p>w</p>");
  const dir = path.join(tmp, "w");
  await mkdir(dir);
  const ws = await openWorkspace(dir);
  expect(await readWorkspacePack(ws)).toBeNull();
  await attachPack(ws, pack);
  const loaded = await readWorkspacePack(ws);
  expect(loaded?.manifest.id).toBe("demo");
  expect(loaded?.dir).toBe(path.join(ws.settingsDir, "pack"));
  expect(await readFile(path.join(ws.settingsDir, "pack", "widgets", "w.html"), "utf8")).toBe("<p>w</p>");
  // 템플릿은 루트에만 있고 팩 폴더로 복사하지 않는다.
  expect(await readdir(path.join(ws.settingsDir, "pack"))).toEqual(["pack.json", "widgets"]);
});

test("이미 팩이 붙은 워크스페이스에 attachPack은 거부(사용자가 고친 팩을 덮어쓰지 않는다)", async () => {
  const dir = path.join(tmp, "w");
  await mkdir(dir);
  const ws = await openWorkspace(dir);
  await attachPack(ws, pack);
  await expect(attachPack(ws, pack)).rejects.toThrow("이미 팩");
});
