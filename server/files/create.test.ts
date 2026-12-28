import { afterEach, beforeEach, expect, test } from "bun:test";
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openWorkspace } from "../workspace/workspace";
import { createMarkdown } from "./create";

let tmp: string;
let root: string;
let outside: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "mdnew-")));
  root = path.join(tmp, "ws");
  outside = path.join(tmp, "outside");
  await mkdir(path.join(root, "docs"), { recursive: true });
  await mkdir(outside);
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

test("빈 .md를 만들고, 이미 있으면 덮어쓰지 않는다", async () => {
  const ws = await openWorkspace(root);
  expect(await createMarkdown(ws, "docs/a.md")).toEqual({ path: "docs/a.md" });
  expect(await readFile(path.join(root, "docs/a.md"), "utf8")).toBe("");
  await writeFile(path.join(root, "docs/a.md"), "쓴 글");
  expect(await createMarkdown(ws, "./docs/a.md")).toEqual({ path: "docs/a.md", existed: true });
  expect(await readFile(path.join(root, "docs/a.md"), "utf8")).toBe("쓴 글");
});

test("워크스페이스 밖(.., 절대 경로, 밖을 가리키는 링크)은 거부하고 아무것도 만들지 않는다", async () => {
  await symlink(outside, path.join(root, "out"));
  await writeFile(path.join(outside, "there.md"), "밖");
  await symlink(path.join(outside, "there.md"), path.join(root, "link.md"));
  await symlink(path.join(outside, "missing.md"), path.join(root, "dangling.md"));
  const ws = await openWorkspace(root);
  for (const bad of ["../x.md", "docs/../../x.md", "docs/../x.md", path.join(outside, "x.md"), path.join(root, "x.md"), "out/x.md", "out/there.md", "link.md", "dangling.md"]) {
    await expect(createMarkdown(ws, bad)).rejects.toThrow();
  }
  expect(await readdir(outside)).toEqual(["there.md"]);
  expect((await readdir(tmp)).sort()).toEqual(["outside", "ws"]);
  expect((await lstat(path.join(root, "dangling.md"))).isSymbolicLink()).toBe(true);
});

test(".md가 아니거나 글이 아니거나 없는 폴더·폴더 이름이면 거부한다", async () => {
  await mkdir(path.join(root, "dir.md"));
  const ws = await openWorkspace(root);
  for (const bad of ["a.txt", ".md", "", 3, null, "a\0.md", "없는폴더/a.md", "dir.md"]) await expect(createMarkdown(ws, bad)).rejects.toThrow();
  expect((await readdir(root)).sort()).toEqual(["dir.md", "docs"]);
});
