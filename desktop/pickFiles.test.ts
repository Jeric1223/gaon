import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, realpath, rm, stat, symlink, utimes, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createPickFiles } from "./pickFiles";

let tmp: string, dir: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "pickfiles-")));
  dir = path.join(tmp, "home", ".gaon", "tmp", "inspect");
});
afterEach(() => rm(tmp, { recursive: true, force: true }));
const mode = async (p: string) => (await stat(p)).mode & 0o777;

test("폴더는 0700, 파일은 0600이고 이름은 여기서 무작위로 정한다", async () => {
  await mkdir(dir, { recursive: true, mode: 0o755 });
  const files = createPickFiles(dir);
  const [a, b] = [await files.save(Buffer.from("a")), await files.save(Buffer.from("b"))];
  expect([await mode(dir), await mode(a), await mode(b)]).toEqual([0o700, 0o600, 0o600]);
  expect([path.dirname(a), path.basename(a)]).toEqual([dir, expect.stringMatching(/^pick-[0-9a-f]{32}\.png$/)]);
  expect(a).not.toBe(b);
  expect(await readFile(a, "utf8")).toBe("a");
});

test("지우는 것은 이 기능이 만든 꼴의 파일뿐이다", async () => {
  const files = createPickFiles(dir);
  const mine = await files.save(Buffer.from("a"));
  const other = path.join(dir, "notes.png");
  const outside = path.join(tmp, path.basename(mine));
  await writeFile(other, "x");
  await writeFile(outside, "x");
  const linkName = path.join(dir, `pick-${"0".repeat(32)}.png`);
  await symlink(outside, linkName);
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
  for (const f of [mine, other, outside]) await utimes(f, old, old);
  await files.remove(other);
  await files.remove(outside);
  await files.remove(path.join(dir, "..", "inspect", "notes.png"));
  await files.sweep();
  expect((await readdir(dir)).sort()).toEqual(["notes.png", path.basename(linkName)].sort());
  expect(existsSync(outside)).toBe(true);
});

test("하루가 안 된 파일은 남기고, remove는 바로 지운다", async () => {
  const files = createPickFiles(dir);
  const a = await files.save(Buffer.from("a"));
  await files.sweep();
  expect(existsSync(a)).toBe(true);
  await files.remove(a);
  expect(await readdir(dir)).toEqual([]);
});

test("폴더가 다른 곳을 가리키는 링크면 쓰지 않는다", async () => {
  const elsewhere = path.join(tmp, "elsewhere");
  await mkdir(elsewhere);
  await mkdir(path.dirname(dir), { recursive: true });
  await symlink(elsewhere, dir);
  await expect(createPickFiles(dir).save(Buffer.from("a"))).rejects.toThrow();
  expect(await readdir(elsewhere)).toEqual([]);
});
