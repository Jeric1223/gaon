import { expect, test } from "bun:test";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openWorkspace } from "../workspace/workspace";
import { listAllFiles, listTree, viewFile } from "./view";

async function ws() {
  const dir = await mkdtemp(path.join(tmpdir(), "view-"));
  return { dir, ws: await openWorkspace(dir) };
}

test("텍스트 파일은 내용을, 너무 길면 앞부분만 잘라 준다", async () => {
  const { dir, ws: w } = await ws();
  await writeFile(path.join(dir, "a.md"), "# 제목\n본문\n");
  expect(await viewFile(w, "a.md")).toEqual({ kind: "text", text: "# 제목\n본문\n", size: 16 });
  await writeFile(path.join(dir, "big.txt"), "x".repeat(600 * 1024));
  const big = await viewFile(w, "big.txt");
  expect(big.kind).toBe("text");
  expect(big.kind === "text" && big.text.length).toBe(512 * 1024);
  expect(big.kind === "text" && big.truncated).toBe(true);
});

test("이미지는 base64로, 바이너리는 크기만 준다", async () => {
  const { dir, ws: w } = await ws();
  await writeFile(path.join(dir, "p.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  expect(await viewFile(w, "p.png")).toEqual({ kind: "image", mediaType: "image/png", data: "iVBORw==", size: 4 });
  await writeFile(path.join(dir, "b.bin"), Buffer.from([1, 0, 2]));
  expect(await viewFile(w, "b.bin")).toEqual({ kind: "binary", size: 3 });
});

test("워크스페이스 밖(.., 절대 경로, 밖을 가리키는 링크)은 거부한다", async () => {
  const { dir, ws: w } = await ws();
  const outside = await mkdtemp(path.join(tmpdir(), "out-"));
  await writeFile(path.join(outside, "secret"), "s");
  await symlink(path.join(outside, "secret"), path.join(dir, "link"));
  await expect(viewFile(w, "../x")).rejects.toThrow("워크스페이스 밖");
  await expect(viewFile(w, path.join(outside, "secret"))).rejects.toThrow("워크스페이스 밖");
  await expect(viewFile(w, "link")).rejects.toThrow("워크스페이스 밖");
});

test("폴더 목록은 폴더 먼저, .git은 빼고 준다", async () => {
  const { dir, ws: w } = await ws();
  await mkdir(path.join(dir, ".git"));
  await mkdir(path.join(dir, "src"));
  await writeFile(path.join(dir, "b.txt"), "");
  await writeFile(path.join(dir, "A.md"), "");
  expect(await listTree(w, "")).toEqual(["src/", "A.md", "b.txt"]);
});

test("빠른 열기용 전체 목록은 node_modules·.git 같은 폴더와 밖을 가리키는 링크를 빼고, 한도를 넘으면 자른다", async () => {
  const { dir, ws: w } = await ws();
  const outside = await mkdtemp(path.join(tmpdir(), "out-"));
  await writeFile(path.join(outside, "secret"), "s");
  await symlink(outside, path.join(dir, "linkdir"));
  for (const d of [".git", "node_modules/pkg", "src/deep"]) await mkdir(path.join(dir, d), { recursive: true });
  await writeFile(path.join(dir, ".git/HEAD"), "");
  await writeFile(path.join(dir, "node_modules/pkg/i.js"), "");
  await writeFile(path.join(dir, "src/deep/b.ts"), "");
  await writeFile(path.join(dir, "a.md"), "");
  expect(await listAllFiles(w)).toEqual({ paths: ["a.md", "src/deep/b.ts"] });
  expect(await listAllFiles(w, 1)).toEqual({ paths: ["a.md"], truncated: true });
});
