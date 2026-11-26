import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { listPacks, loadPack } from "./loader";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "pack-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const base = () => ({
  id: "demo",
  name: "Demo",
  description: "d",
  onboarding: ["harness"],
  tabs: [{ id: "home", title: "홈", widgets: [{ type: "markdown", source: "portfolio.md" }] }],
  summary: [],
});

async function write(manifest: unknown, sub = "demo") {
  const dir = path.join(tmp, sub);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "pack.json"), JSON.stringify(manifest));
  return dir;
}

test("유효한 팩 로드 성공", async () => {
  const dir = await write(base());
  const p = await loadPack(dir);
  expect(p.manifest.id).toBe("demo");
  expect(p.dir).toBe(dir);
});

test("알 수 없는 위젯 type은 에러", async () => {
  const m = base();
  m.tabs[0].widgets = [{ type: "nope" } as never];
  await expect(loadPack(await write(m))).rejects.toThrow();
});

test("중복 탭 id는 에러", async () => {
  const m = base();
  m.tabs.push({ id: "home", title: "또", widgets: [] });
  await expect(loadPack(await write(m))).rejects.toThrow(/중복 탭/);
});

test("source에 ../ 또는 절대 경로는 에러", async () => {
  for (const bad of ["../x.md", "/etc/passwd", "a/../../x.md"]) {
    const m = base();
    m.tabs[0].widgets = [{ type: "markdown", source: bad }];
    await expect(loadPack(await write(m))).rejects.toThrow();
  }
});

test("md#제목 형식 source는 허용", async () => {
  const m = base();
  m.tabs[0].widgets = [{ type: "table", source: "portfolio.md#보유 종목" } as never];
  await loadPack(await write(m));
});

test("custom entry와 templates의 탈출 경로도 에러", async () => {
  const a = base();
  a.tabs[0].widgets = [{ type: "custom", entry: "../evil.html", permissions: [] } as never];
  await expect(loadPack(await write(a))).rejects.toThrow();
  const b = { ...base(), templates: ["/etc/x"] };
  await expect(loadPack(await write(b))).rejects.toThrow();
});

test("mcp tools에 등급 없는 도구는 에러", async () => {
  const m = { ...base(), mcp: { toss: { command: "npx", args: [], tools: { toss_get_price: "read", toss_x: "none" } } } };
  await expect(loadPack(await write(m))).rejects.toThrow();
  const m2 = { ...base(), mcp: { toss: { command: "npx", args: [], tools: { toss_x: null } } } };
  await expect(loadPack(await write(m2))).rejects.toThrow();
});

test("listPacks는 깨진 팩을 건너뛰고 나머지를 반환", async () => {
  await write(base(), "good");
  await write({ id: "BAD" }, "bad");
  const packs = await listPacks([tmp]);
  expect(packs.map((p) => p.manifest.id)).toEqual(["demo"]);
});
