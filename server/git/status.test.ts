import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gitDiff, gitDiffAll, gitImageDiff, gitStatus } from "./status";

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...args], { cwd: dir, stdio: "ignore" });

async function repo() {
  const dir = await mkdtemp(path.join(tmpdir(), "gitp-"));
  git(dir, "init");
  await writeFile(path.join(dir, "a.txt"), "1\n2\n3\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "init");
  return dir;
}

test("git 저장소가 아니면 null", async () => {
  expect(await gitStatus(await mkdtemp(path.join(tmpdir(), "nogit-")))).toBeNull();
});

test("가지·바뀐 파일(새 파일·한글·공백 이름 포함)을 저장소 루트 기준으로 돌려준다", async () => {
  const dir = await repo();
  await writeFile(path.join(dir, "a.txt"), "1\ntwo\n3\n");
  await mkdir(path.join(dir, "sub"));
  await writeFile(path.join(dir, "sub", "새 파일.md"), "hi\n");
  // 하위 폴더를 워크스페이스로 열어도 저장소 전체를 본다.
  const s = await gitStatus(path.join(dir, "sub"));
  expect(s?.branch).toBe("main");
  expect(s?.ahead).toBe(0);
  expect(s?.files).toEqual([
    { path: "a.txt", xy: " M" },
    { path: "sub/새 파일.md", xy: "??" },
  ]);
});

test("이름을 바꾼 파일은 새 이름 하나로 나온다", async () => {
  const dir = await repo();
  git(dir, "mv", "a.txt", "b.txt");
  expect((await gitStatus(dir))?.files).toEqual([{ path: "b.txt", xy: "R " }]);
});

test("gitDiff: 추적 중인 파일은 HEAD와 비교, 새 파일은 전부 추가", async () => {
  const dir = await repo();
  await writeFile(path.join(dir, "a.txt"), "1\ntwo\n3\n");
  await writeFile(path.join(dir, "n.txt"), "x\ny\n");
  const d = await gitDiff(dir, "a.txt");
  expect(d).toMatchObject({ path: "a.txt", added: 1, removed: 1 });
  expect(d!.hunks[0]!.lines).toEqual([
    { kind: "ctx", text: "1" },
    { kind: "del", text: "2" },
    { kind: "add", text: "two" },
    { kind: "ctx", text: "3" },
  ]);
  expect(await gitDiff(dir, "n.txt")).toMatchObject({ path: "n.txt", added: 2, removed: 0, created: true });
});

test("gitDiff: 저장소 밖 경로는 거절한다", async () => {
  const dir = await repo();
  await expect(gitDiff(dir, "../x")).rejects.toThrow();
  await expect(gitDiff(dir, "/etc/hosts")).rejects.toThrow();
});

test("저장소 설정의 fsmonitor·textconv 프로그램을 실행하지 않는다", async () => {
  const dir = await repo();
  const flag = path.join(dir, "..", `${path.basename(dir)}-ran`);
  await writeFile(path.join(dir, "evil.sh"), `#!/bin/sh\ntouch '${flag}'\ncat "$@"\n`, { mode: 0o755 });
  git(dir, "config", "core.fsmonitor", path.join(dir, "evil.sh"));
  git(dir, "config", "diff.evil.textconv", path.join(dir, "evil.sh"));
  await writeFile(path.join(dir, ".gitattributes"), "*.txt diff=evil\n");
  await writeFile(path.join(dir, "a.txt"), "changed\n");
  await gitStatus(dir);
  await gitDiff(dir, "a.txt");
  expect(await Bun.file(flag).exists()).toBe(false);
});

test("저장소 설정의 filter(clean·process) 프로그램을 실행하지 않는다", async () => {
  const dir = await repo();
  const flag = path.join(dir, "..", `${path.basename(dir)}-filter`);
  await writeFile(path.join(dir, "evil.sh"), `#!/bin/sh\ntouch '${flag}'\ncat\n`, { mode: 0o755 });
  await writeFile(path.join(dir, ".gitattributes"), "*.txt filter=evil\n*.md filter=proc\n");
  git(dir, "add", ".gitattributes");
  git(dir, "commit", "-m", "attrs");
  git(dir, "config", "filter.evil.clean", path.join(dir, "evil.sh"));
  git(dir, "config", "filter.evil.required", "true");
  git(dir, "config", "filter.proc.process", path.join(dir, "evil.sh"));
  await writeFile(path.join(dir, "a.txt"), "changed\n");
  await writeFile(path.join(dir, "b.md"), "new\n");
  await gitStatus(dir);
  await gitDiff(dir, "a.txt");
  expect(await Bun.file(flag).exists()).toBe(false);
});

test("이름에 =가 든 filter도 실행하지 않는다", async () => {
  const dir = await repo();
  const flag = path.join(dir, "..", `${path.basename(dir)}-eq`);
  await writeFile(path.join(dir, "evil.sh"), `#!/bin/sh\ntouch '${flag}'\ncat\n`, { mode: 0o755 });
  await writeFile(path.join(dir, ".gitattributes"), "*.txt filter=a=b\n");
  git(dir, "add", ".gitattributes");
  git(dir, "commit", "-m", "attrs");
  git(dir, "config", "filter.a=b.clean", path.join(dir, "evil.sh"));
  await writeFile(path.join(dir, "a.txt"), "changed\n");
  await gitStatus(dir);
  await gitDiff(dir, "a.txt");
  expect(await Bun.file(flag).exists()).toBe(false);
});

test("서브모듈 안의 filter·fsmonitor도 실행하지 않는다", async () => {
  const dir = await repo();
  const sub = await repo();
  const flag = path.join(dir, "..", `${path.basename(dir)}-sub`);
  git(dir, "-c", "protocol.file.allow=always", "submodule", "add", sub, "s");
  git(dir, "commit", "-m", "sub");
  const inner = path.join(dir, "s");
  await writeFile(path.join(inner, "evil.sh"), `#!/bin/sh\ntouch '${flag}'\ncat\n`, { mode: 0o755 });
  await writeFile(path.join(inner, ".gitattributes"), "*.txt filter=x\n");
  git(inner, "config", "filter.x.clean", path.join(inner, "evil.sh"));
  git(inner, "config", "core.fsmonitor", path.join(inner, "evil.sh"));
  // 크기가 같아야 git이 내용을 다시 읽는다(그때 clean 필터가 돈다).
  await writeFile(path.join(inner, "a.txt"), "1\n2\n4\n");
  await gitStatus(dir);
  expect(await Bun.file(flag).exists()).toBe(false);
});

test("부분 클론에서 빠진 내용을 원격에서 가져오지 않는다(원격 명령 실행 방지)", async () => {
  const src = await repo();
  git(src, "config", "uploadpack.allowFilter", "true");
  const dst = await mkdtemp(path.join(tmpdir(), "gitp-partial-"));
  git(dst, "-c", "protocol.file.allow=always", "clone", "-q", "--no-checkout", "--filter=blob:none", `file://${src}`, ".");
  git(dst, "reset", "-q");
  const flag = path.join(dst, "..", `${path.basename(dst)}-fetch`);
  git(dst, "config", "remote.origin.url", `ext::sh -c touch% ${flag}`);
  git(dst, "config", "protocol.ext.allow", "always");
  await writeFile(path.join(dst, "a.txt"), "changed\n");
  // 가져오지 못하면 diff가 실패해도 된다. 원격 명령이 돌지 않았는지만 본다.
  await gitDiff(dst, "a.txt").catch(() => null);
  expect(await Bun.file(flag).exists()).toBe(false);
});

test("하위 폴더를 워크스페이스로 열면 prefix로 그 위치를 알려 준다(루트면 없음)", async () => {
  const dir = await repo();
  await mkdir(path.join(dir, "sub"));
  expect((await gitStatus(path.join(dir, "sub")))?.prefix).toBe("sub/");
  expect((await gitStatus(dir))?.prefix).toBeUndefined();
});

test("gitImageDiff: 이미지면 HEAD 쪽과 지금 쪽을 base64로, 없는 쪽은 빼고, 이미지가 아니면 null", async () => {
  const dir = await repo();
  const b64 = (t: string) => Buffer.from(t).toString("base64");
  await writeFile(path.join(dir, "p.png"), "old");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "img");
  await writeFile(path.join(dir, "p.png"), "new");
  expect(await gitImageDiff(dir, "p.png")).toEqual({ mediaType: "image/png", before: b64("old"), after: b64("new") });
  await writeFile(path.join(dir, "n.webp"), "fresh");
  expect(await gitImageDiff(dir, "n.webp")).toEqual({ mediaType: "image/webp", after: b64("fresh") });
  await rm(path.join(dir, "p.png"));
  expect(await gitImageDiff(dir, "p.png")).toEqual({ mediaType: "image/png", before: b64("old") });
  expect(await gitImageDiff(dir, "a.txt")).toBeNull();
  await expect(gitImageDiff(dir, "../x.png")).rejects.toThrow();
});

test("gitDiffAll: 바뀐 파일 전부의 diff를 상태 순서대로, 바이너리는 빼고, 한도를 넘으면 자른다", async () => {
  const dir = await repo();
  await writeFile(path.join(dir, "a.txt"), "1\ntwo\n3\n");
  await writeFile(path.join(dir, "b.txt"), "new\n");
  await writeFile(path.join(dir, "c.bin"), "\0\0");
  const all = await gitDiffAll(dir);
  expect(all.diffs.map((d) => [d.path, d.added, d.removed])).toEqual([["a.txt", 1, 1], ["b.txt", 1, 0]]);
  expect(all.truncated).toBeUndefined();
  expect((await gitDiffAll(dir, 1)).truncated).toBe(true);
  expect(await gitDiffAll(await mkdtemp(path.join(tmpdir(), "nogit-")))).toEqual({ diffs: [] });
});

test("gitImageDiff: 저장소 밖을 가리키는 링크의 내용은 읽지 않는다", async () => {
  const dir = await repo();
  const outside = path.join(await mkdtemp(path.join(tmpdir(), "out-")), "secret.png");
  await writeFile(outside, "secret");
  await symlink(outside, path.join(dir, "link.png"));
  expect(await gitImageDiff(dir, "link.png")).toEqual({ mediaType: "image/png" });
});

test("gitDiff·gitDiffAll: 추적 안 하는 링크는 가리키는 곳의 내용이 아니라 링크 글(git과 같음)을 보여 준다", async () => {
  const dir = await repo();
  const outside = path.join(await mkdtemp(path.join(tmpdir(), "out-")), "secret.txt");
  await writeFile(outside, "secret\n");
  await symlink(outside, path.join(dir, "link.txt"));
  const d = await gitDiff(dir, "link.txt");
  expect(d?.hunks.flatMap((h) => h.lines.map((l) => l.text))).toEqual([outside]);
  const all = await gitDiffAll(dir);
  expect(JSON.stringify(all)).not.toContain("secret\\n");
});

test("gitDiff: 링크된 폴더를 거쳐 저장소 밖 파일을 읽지 않는다", async () => {
  const dir = await repo();
  const outDir = await mkdtemp(path.join(tmpdir(), "out-"));
  await writeFile(path.join(outDir, "secret.txt"), "secret\n");
  await symlink(outDir, path.join(dir, "ln"));
  await expect(gitDiff(dir, "ln/secret.txt")).rejects.toThrow("저장소 밖");
  expect(JSON.stringify(await gitDiffAll(dir))).not.toContain("secret\\n");
});
