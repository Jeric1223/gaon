import { expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Workspace } from "../workspace/workspace";
import { listCommands } from "./list";

test("listCommands는 하네스 명령·프로젝트 스킬·.claude/commands를 이름순으로 돌려준다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "cmds-"));
  await mkdir(path.join(dir, ".claude/skills/weekly"), { recursive: true });
  await writeFile(path.join(dir, ".claude/skills/weekly/SKILL.md"), "---\nname: weekly\ndescription: 주간 점검\n---\n본문");
  await mkdir(path.join(dir, ".claude/commands"), { recursive: true });
  await writeFile(path.join(dir, ".claude/commands/deploy.md"), "배포해");
  await writeFile(path.join(dir, ".claude/commands/notes.txt"), "무시");
  const list = await listCommands({ dir } as Workspace);
  const names = list.map((c) => c.name);
  expect(names).toEqual([...names].sort());
  expect(list.find((c) => c.name === "compact")?.kind).toBe("harness");
  expect(list.find((c) => c.name === "weekly")).toEqual({ name: "weekly", kind: "skill", description: "주간 점검" });
  expect(list.find((c) => c.name === "deploy")).toEqual({ name: "deploy", kind: "custom" });
  expect(names).not.toContain("notes");
});

test("스킬·명령 폴더가 없으면 하네스 명령만 돌려준다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "cmds-"));
  const list = await listCommands({ dir } as Workspace);
  expect(list.every((c) => c.kind === "harness")).toBe(true);
  expect(list.length).toBeGreaterThan(0);
});
