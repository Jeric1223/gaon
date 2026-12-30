import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Workspace } from "../workspace/workspace";
import { SharedSkills } from "./shared";

async function setup() {
  const dir = await mkdtemp(path.join(tmpdir(), "shared-"));
  const ws = { dir: path.join(dir, "ws") } as Workspace;
  const skill = async (name: string, head = "", body = "글을 정리한다") => {
    const at = path.join(ws.dir, ".claude/skills", name);
    await mkdir(at, { recursive: true });
    await writeFile(path.join(at, "SKILL.md"), `---\nname: ${name}\ndescription: d\n${head}---\n\n${body}`);
    return at;
  };
  return { dir, ws, skill, shared: new SharedSkills(path.join(dir, "shared")) };
}

test("올리면 모든 곳의 플러그인으로 옮기고, 내리면 프로젝트로 돌아온다", async () => {
  const { dir, ws, skill, shared } = await setup();
  expect(shared.plugin()).toBeUndefined();
  const at = await skill("weekly");
  await shared.share(ws, "weekly");
  expect(existsSync(at)).toBe(false);
  expect((await shared.list()).map((s) => s.name)).toEqual(["weekly"]);
  const plugin = shared.plugin()!;
  expect(JSON.parse(await readFile(path.join(plugin, ".claude-plugin/plugin.json"), "utf8")).name).toBe("my");
  expect(existsSync(path.join(plugin, "skills/weekly/SKILL.md"))).toBe(true);
  await shared.unshare(ws, "weekly");
  expect([existsSync(at), shared.plugin()]).toEqual([true, undefined]);
  await rm(dir, { recursive: true, force: true });
});

test("권한·명령이 생기는 스킬, 반복 일정, 링크, 겹치는 이름, 이상한 이름은 거부한다", async () => {
  const { dir, ws, skill, shared } = await setup();
  await skill("tools", "allowed-tools: Bash\n");
  await skill("cron", "schedule: 0 9 * * *\n");
  const linked = await skill("linked");
  await symlink("/etc/hosts", path.join(linked, "hosts"));
  for (const name of ["tools", "cron", "linked", "../x", "없음"]) await expect(shared.share(ws, name)).rejects.toThrow();
  expect(await shared.list()).toEqual([]);
  await shared.save({ name: "dup", description: "d", body: "b" });
  const at = await skill("dup", "", "프로젝트 것");
  await expect(shared.share(ws, "dup")).rejects.toThrow("같은 이름");
  expect(await readFile(path.join(at, "SKILL.md"), "utf8")).toContain("프로젝트 것");
  await expect(shared.save({ name: "s", description: "d", body: "b", schedule: "0 9 * * *" })).rejects.toThrow();
  await rm(dir, { recursive: true, force: true });
});
