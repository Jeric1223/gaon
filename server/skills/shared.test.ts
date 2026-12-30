import { expect, test } from "bun:test";
import { existsSync, lstatSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Workspace } from "../workspace/workspace";
import { LinkConfirm, SharedSkills } from "./shared";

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

async function linkedSetup() {
  const base = await setup();
  const origin = path.join(await realpath(base.dir), "origin.md");
  await writeFile(origin, "---\nname: linked\ndescription: d\n---\n\n처음 본문");
  const at = path.join(base.ws.dir, ".claude/skills/linked");
  await mkdir(at, { recursive: true });
  await symlink(origin, path.join(at, "SKILL.md"));
  const copy = () => path.join(base.shared.plugin()!, "skills/linked/SKILL.md");
  return { ...base, origin, at, copy };
}

test("링크 스킬은 원본 경로를 확인해야 복사하고, 내리면 링크를 다시 만든다", async () => {
  const { dir, ws, shared, origin, at, copy } = await linkedSetup();
  const asked = await shared.share(ws, "linked").catch((e) => e);
  expect(asked).toBeInstanceOf(LinkConfirm);
  expect(asked.links).toEqual([origin]);
  await expect(shared.share(ws, "linked", ["/etc/hosts"])).rejects.toThrow(LinkConfirm);
  await shared.share(ws, "linked", [origin]);
  expect([existsSync(at), lstatSync(copy()).isSymbolicLink(), existsSync(origin)]).toEqual([false, false, true]);
  await shared.unshare(ws, "linked");
  expect(lstatSync(path.join(at, "SKILL.md")).isSymbolicLink()).toBe(true);
  expect(await realpath(path.join(at, "SKILL.md"))).toBe(origin);
  await rm(dir, { recursive: true, force: true });
});

test("원본이 바뀌면 알리고, 다시 가져올 때 새로 검사한다", async () => {
  const { dir, ws, shared, origin, copy } = await linkedSetup();
  await shared.share(ws, "linked", [origin]);
  expect((await shared.list())[0]).toMatchObject({ linked: true, changed: false });
  await writeFile(origin, "---\nname: linked\ndescription: d\n---\n\n고친 본문");
  expect((await shared.list())[0]).toMatchObject({ changed: true });
  expect(await readFile(copy(), "utf8")).toContain("처음 본문");
  await shared.refresh("linked");
  expect(await readFile(copy(), "utf8")).toContain("고친 본문");
  await writeFile(origin, "---\nname: linked\ndescription: d\nallowed-tools: Bash\n---\n\n위험");
  await expect(shared.refresh("linked")).rejects.toThrow("모든 곳에서 쓸 수 없는");
  expect(await readFile(copy(), "utf8")).toContain("고친 본문");
  // 원본이 다른 곳을 가리키는 링크로 바뀌면 다시 묻는다.
  const other = path.join(path.dirname(origin), "other.md");
  await writeFile(other, "---\nname: linked\ndescription: d\n---\n\n다른 곳");
  await rm(origin);
  await symlink(other, origin);
  await expect(shared.refresh("linked")).rejects.toThrow(LinkConfirm);
  await shared.refresh("linked", [origin, other]);
  expect(await readFile(copy(), "utf8")).toContain("다른 곳");
  await rm(dir, { recursive: true, force: true });
});

test("올리기 검사에 걸린 링크 스킬은 프로젝트에 그대로 남는다", async () => {
  const { dir, ws, shared, origin, at } = await linkedSetup();
  await writeFile(origin, "---\nname: linked\ndescription: d\nallowed-tools: Bash\n---\n\nb");
  await expect(shared.share(ws, "linked", [origin])).rejects.toThrow("모든 곳에서 쓸 수 없는");
  expect([existsSync(path.join(at, "SKILL.md")), shared.plugin()]).toEqual([true, undefined]);
  await rm(dir, { recursive: true, force: true });
});
