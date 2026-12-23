import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeSummary } from "./changes";

test("고친 파일뿐 아니라 새로 만든 파일과 스테이지한 파일도 보인다", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gaon-changes-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a]);
  git("init", "-q");
  writeFileSync(join(dir, "staged.txt"), "1\n");
  git("add", "staged.txt");
  writeFileSync(join(dir, "new.txt"), "2\n");
  const s = await changeSummary(dir);
  rmSync(dir, { recursive: true, force: true });
  expect(s).toContain("staged.txt");
  expect(s).toContain("new.txt");
});

test("git 저장소가 아니면 빈 글", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gaon-nogit-"));
  expect(await changeSummary(dir)).toBe("");
  rmSync(dir, { recursive: true, force: true });
});
