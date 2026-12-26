// 프로젝트 목록. 임시 폴더의 진짜 파일과 링크로 확인한다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MAX_DESCRIPTION, ProjectStore, readmeLine } from "./projects";

let tmp: string;
let at: number;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "projects-")));
  at = 1000;
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const folder = async (name: string, readme?: string) => {
  const dir = path.join(tmp, name);
  await mkdir(dir, { recursive: true });
  if (readme !== undefined) await writeFile(path.join(dir, "README.md"), readme);
  return dir;
};
const store = () => new ProjectStore(path.join(tmp, "state", "projects.json"), () => at++);

test("연 폴더를 이름·경로·설명·마지막 사용 시각으로 기억하고 다시 켜도 남는다", async () => {
  const a = await folder("a", "\n![badge](x)\n<p align=center>\n# 첫 프로젝트\n본문\n");
  const b = await folder("b");
  const s = store();
  await s.touch(a);
  await s.touch(b);
  await s.touch(a);
  expect((await store().list()).map(({ id: _, ...p }) => p)).toEqual([
    { name: "a", path: a, description: "첫 프로젝트", lastUsedAt: 1002 },
    { name: "b", path: b, description: "", lastUsedAt: 1001 },
  ]);
  expect((await stat(path.join(tmp, "state", "projects.json"))).mode & 0o777).toBe(0o600);
});

test("링크로 열어도 실제 폴더 하나로 기억한다", async () => {
  const a = await folder("a");
  await symlink(a, path.join(tmp, "link"));
  const s = store();
  await s.touch(a);
  await s.touch(path.join(tmp, "link"));
  expect((await s.list()).map((p) => p.path)).toEqual([a]);
});

test("고친 설명은 다시 열어도 덮지 않고, 뺀 폴더는 다시 열면 다시 기억한다", async () => {
  const a = await folder("a", "# 원래\n");
  const s = store();
  await s.touch(a);
  const id = (await s.list())[0]!.id;
  await s.describe(id, "  내가\n적은 설명  ");
  await s.touch(a);
  expect((await s.list())[0]!.description).toBe("내가 적은 설명");
  await s.remove(id);
  expect(await s.list()).toEqual([]);
  await expect(s.resolve(id)).rejects.toThrow("목록에 없는");
  await s.touch(a);
  expect((await s.list())[0]!.description).toBe("원래");
});

test("모르는 id·경로를 id로 준 값·잘못된 설명은 거부한다", async () => {
  const a = await folder("a");
  const s = store();
  await s.touch(a);
  const id = (await s.list())[0]!.id;
  for (const bad of ["x", a, undefined, 1]) {
    await expect(s.resolve(bad)).rejects.toThrow("목록에 없는");
    await expect(s.remove(bad)).rejects.toThrow("목록에 없는");
    await expect(s.describe(bad, "d")).rejects.toThrow("목록에 없는");
  }
  for (const bad of [1, undefined, "가".repeat(1001)]) await expect(s.describe(id, bad)).rejects.toThrow("설명은");
  expect((await s.resolve(id)).path).toBe(a);
});

test("폴더가 없어지거나 링크로 바뀌면 그 프로젝트는 쓰지 않는다", async () => {
  const a = await folder("a");
  const other = await folder("other");
  const s = store();
  await s.touch(a);
  const id = (await s.list())[0]!.id;
  await rename(a, `${a}-moved`);
  await expect(s.resolve(id)).rejects.toThrow("옮겨졌거나");
  await symlink(other, a);
  await expect(s.resolve(id)).rejects.toThrow("옮겨졌거나");
});

test("README가 폴더 밖을 가리키는 링크면 읽지 않는다", async () => {
  await writeFile(path.join(tmp, "outside.txt"), "밖의 글\n");
  const a = await folder("a");
  await symlink(path.join(tmp, "outside.txt"), path.join(a, "README.md"));
  expect(await readmeLine(a)).toBe("");
  // 폴더 이름이 앞부분만 같은 곳도 밖이다.
  await writeFile(path.join(await folder("b-secret"), "x"), "옆 폴더\n");
  const b = await folder("b");
  await symlink(path.join(tmp, "b-secret", "x"), path.join(b, "README.md"));
  expect(await readmeLine(b)).toBe("");
  const c = await folder("c");
  await writeFile(path.join(c, "doc.md"), "안의 글\n");
  await symlink(path.join(c, "doc.md"), path.join(c, "README.md"));
  expect(await readmeLine(c)).toBe("안의 글");
});

test("설명은 비밀을 가린 뒤 길이를 자른다", async () => {
  const token = `ghp_${"a1B2".repeat(9)}`;
  for (const [line, gone] of [
    [`배포 token=abc123secret`, "abc123secret"],
    [`${"가".repeat(MAX_DESCRIPTION - 8)} ${token}`, "ghp_"],
    ["원격 https://user:hunter2@example.com/r.git", "hunter2"],
  ] as const) {
    const got = await readmeLine(await folder(`s${gone}`, `${line}\n`));
    expect(got).not.toContain(gone);
    expect([...got].length).toBeLessThanOrEqual(MAX_DESCRIPTION);
  }
  expect([...(await readmeLine(await folder("long", "나".repeat(5000))))]).toHaveLength(MAX_DESCRIPTION);
});

test("목록 파일이 깨졌으면 .bad로 옮기고 빈 목록으로 시작한다", async () => {
  const file = path.join(tmp, "projects.json");
  await writeFile(file, "{");
  expect(await new ProjectStore(file).list()).toEqual([]);
  expect(await readFile(`${file}.bad`, "utf8")).toBe("{");
});
