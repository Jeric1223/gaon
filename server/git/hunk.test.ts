// 덩어리 버리기. 임시 폴더의 진짜 git 저장소에서, 고른 곳 말고는 바이트가 그대로인지 본다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readlink, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { diffWithDiscard, discardable, discardHunk } from "./hunk";
import { git } from "./prFixture";
import { gitDiff } from "./status";

let tmp: string;
let repo: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "hunk-")));
  repo = path.join(tmp, "repo");
  await mkdir(repo);
  git(repo, "init", "-b", "main");
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const at = (file: string) => path.join(repo, file);
const put = async (file: string, data: string | Buffer) => {
  await mkdir(path.dirname(at(file)), { recursive: true });
  await writeFile(at(file), data);
};
const bytes = (file: string) => readFile(at(file));
const read = (file: string) => readFile(at(file), "utf8");
const commit = () => {
  git(repo, "add", "-A");
  git(repo, "commit", "--allow-empty", "-m", "c");
};
/** index의 내용 전부(모드·blob 해시·경로). */
const index = () => git(repo, "ls-files", "-s", "-z");
const lines = (changes: Record<number, string> = {}, eol = "\n") => Array.from({ length: 30 }, (_, i) => `${changes[i + 1] ?? `줄 ${i + 1}`}${eol}`).join("");

const rev = async (file: string) => {
  const d = await discardable(repo, file);
  if (!("rev" in d)) throw new Error(d.reason);
  return d;
};
const discard = async (file: string, hunk = 0) => discardHunk(repo, { path: file, hunk, rev: (await rev(file)).rev });
const reason = async (file: string) => {
  const d = await discardable(repo, file);
  return "reason" in d ? d.reason : "";
};

test("고른 덩어리만 되돌리고, 같은 파일의 다른 덩어리·다른 파일·올린 내용은 바이트 그대로다", async () => {
  await put("a.txt", lines());
  await put("other.txt", lines());
  await put("staged.txt", "s\n");
  commit();
  await put("staged.txt", "s 올림\n");
  git(repo, "add", "staged.txt");
  await put("staged.txt", "s 올림\n안 올림\n");
  await put("other.txt", lines({ 5: "다른 파일 수정" }));
  await put("new.txt", "새 파일\n");
  await put("a.txt", lines({ 2: "첫 수정", 15: "둘째 수정\n끼운 줄", 28: "셋째 수정" }));
  const keep = async () => [index(), await bytes("other.txt"), await bytes("staged.txt"), await bytes("new.txt")];
  const before = await keep();

  await discard("a.txt", 1);
  expect(await bytes("a.txt")).toEqual(Buffer.from(lines({ 2: "첫 수정", 28: "셋째 수정" })));
  expect(await keep()).toEqual(before);
});

test("올린 덩어리와 겹치지 않는 덩어리는 버리고 index는 그대로, 겹치는 덩어리는 거부한다", async () => {
  await put("a.txt", lines());
  commit();
  await put("a.txt", lines({ 2: "올린 수정" }));
  git(repo, "add", "a.txt");
  await put("a.txt", lines({ 2: "올린 수정", 20: "안 올린 수정" }));
  const staged = index();
  const got = await rev("a.txt");
  expect(got.staged).toEqual([0]);
  await expect(discardHunk(repo, { path: "a.txt", hunk: 0, rev: got.rev })).rejects.toThrow("올린 변경과 겹치는");
  expect(await read("a.txt")).toBe(lines({ 2: "올린 수정", 20: "안 올린 수정" }));
  await discardHunk(repo, { path: "a.txt", hunk: 1, rev: got.rev });
  expect(await read("a.txt")).toBe(lines({ 2: "올린 수정" }));
  expect(index()).toBe(staged);
});

test("올린 줄 삽입·삭제와 겹치는 덩어리도 거부한다", async () => {
  for (const change of [{ 10: "줄 10\n올려 끼움" }, { 10: "" }]) {
    await put("a.txt", lines());
    commit();
    await put("a.txt", lines(change));
    git(repo, "add", "a.txt");
    await put("a.txt", lines({ ...change, 11: "안 올림" }));
    expect((await rev("a.txt")).staged).toEqual([0]);
    git(repo, "reset", "-q", "--hard");
  }
});

test("화면이 본 뒤에 파일이나 HEAD·index가 바뀌면 아무것도 바꾸지 않는다", async () => {
  await put("a.txt", lines());
  commit();
  await put("a.txt", lines({ 2: "본 수정" }));
  const seen = (await rev("a.txt")).rev;
  const stale = async () => {
    const before = [await bytes("a.txt"), index()];
    await expect(discardHunk(repo, { path: "a.txt", hunk: 0, rev: seen })).rejects.toThrow("화면에 보인 뒤에 파일이 바뀌어");
    expect([await bytes("a.txt"), index()]).toEqual(before);
  };
  await put("a.txt", lines({ 2: "본 수정", 25: "그 뒤 수정" }));
  await stale();
  await put("a.txt", lines({ 2: "다르게" }));
  await stale();
  await put("new.txt", "처음");
  const newSeen = (await rev("new.txt")).rev;
  await put("new.txt", "바뀜");
  await expect(discardHunk(repo, { path: "new.txt", hunk: 0, rev: newSeen })).rejects.toThrow("바뀌어");
  expect(await read("new.txt")).toBe("바뀜");
});

test("없는 덩어리 번호는 거부한다", async () => {
  await put("a.txt", lines());
  commit();
  await put("a.txt", lines({ 2: "x" }));
  await expect(discard("a.txt", 1)).rejects.toThrow("없는 덩어리");
  expect(await read("a.txt")).toBe(lines({ 2: "x" }));
});

test("파일 끝 줄바꿈이 없는 쪽을 그대로 되살린다", async () => {
  for (const [head, work] of [["a\nb", "a\nB"], ["a\nb", "a\nb\n"], ["a\nb\n", "a\nb"], ["a\nb", "a\nb\nc"], ["", "x"]] as const) {
    await put("a.txt", head);
    git(repo, "add", "-A");
    git(repo, "commit", "--allow-empty", "-m", "c");
    await put("a.txt", work);
    await discard("a.txt");
    expect(await read("a.txt")).toBe(head);
  }
});

test("지운 줄만 있거나 전부 지운 덩어리, 끼운 줄만 있는 덩어리", async () => {
  await put("a.txt", lines());
  commit();
  for (const work of ["", lines({ 1: "앞\n줄 1" }), lines({ 30: "줄 30\n뒤" }), lines().replace("줄 1\n", "")]) {
    await put("a.txt", work);
    await discard("a.txt");
    expect(await read("a.txt")).toBe(lines());
  }
});

test("CRLF 파일은 줄 끝을 지키고, autocrlf 작업 파일도 CRLF로 되돌린다", async () => {
  await put("crlf.txt", lines({}, "\r\n"));
  commit();
  await put("crlf.txt", lines({ 2: "고침", 20: "고침" }, "\r\n"));
  await discard("crlf.txt");
  expect(await read("crlf.txt")).toBe(lines({ 20: "고침" }, "\r\n"));

  await put("auto.txt", lines());
  commit();
  git(repo, "config", "core.autocrlf", "true");
  await put("auto.txt", lines({ 2: "고침", 20: "고침" }, "\r\n"));
  await discard("auto.txt");
  expect(await read("auto.txt")).toBe(lines({ 20: "고침" }, "\r\n"));
});

test("diff에 보인 것과 파일 바이트가 다르면(줄 끝이 섞인 autocrlf 파일) 바꾸지 않는다", async () => {
  await put("a.txt", lines());
  commit();
  git(repo, "config", "core.autocrlf", "true");
  const mixed = lines({ 2: "고침\r", 3: "고침" });
  await put("a.txt", mixed);
  await expect(discard("a.txt")).rejects.toThrow("화면에 보인 내용과 파일이 달라");
  expect(await read("a.txt")).toBe(mixed);
});

test("공백·한글·대괄호 경로와 실행 권한을 지킨다. 대괄호가 다른 파일을 고르지 않는다", async () => {
  const name = "한 글 폴더/내 파일 [1].sh";
  await put(name, lines());
  await put("한 글 폴더/내 파일 1.sh", lines());
  await chmod(at(name), 0o755);
  commit();
  await put(name, lines({ 2: "고침" }));
  await put("한 글 폴더/내 파일 1.sh", lines({ 2: "남아야 함" }));
  expect((await gitDiff(repo, name))!.hunks).toHaveLength(1);
  await discard(name);
  expect(await read(name)).toBe(lines());
  expect((await stat(at(name))).mode & 0o777).toBe(0o755);
  expect(await read("한 글 폴더/내 파일 1.sh")).toBe(lines({ 2: "남아야 함" }));
});

test("새 파일은 삭제하고, 삭제한 파일은 HEAD 내용과 권한으로 되살린다", async () => {
  await put("d/gone.sh", "#!/bin/sh\necho\n");
  await chmod(at("d/gone.sh"), 0o755);
  commit();
  await put("새 파일.txt", "x\n");
  expect((await rev("새 파일.txt")).kind).toBe("newFile");
  await discard("새 파일.txt");
  await expect(lstat(at("새 파일.txt"))).rejects.toThrow();

  await rm(at("d"), { recursive: true });
  expect((await rev("d/gone.sh")).kind).toBe("deleted");
  await discard("d/gone.sh");
  expect(await read("d/gone.sh")).toBe("#!/bin/sh\necho\n");
  expect((await stat(at("d/gone.sh"))).mode & 0o777).toBe(0o755);
  expect(git(repo, "status", "--porcelain")).toBe("");
});

test("지원하지 않는 경우는 이유를 알리고 바꾸지 않는다: 바이너리·UTF-8 아님·올린 것·이름 변경", async () => {
  await put("bin", Buffer.from([0, 1, 2]));
  await put("latin", Buffer.from("caf\xe9\n", "latin1"));
  await put("old.txt", lines());
  await put("only.txt", "a\n");
  await put("del.txt", "a\n");
  commit();
  await put("bin", Buffer.from([0, 9]));
  await put("latin", Buffer.from("caf\xe9!\n", "latin1"));
  git(repo, "mv", "old.txt", "moved.txt");
  await put("only.txt", "b\n");
  await put("added.txt", "a\n");
  git(repo, "add", "only.txt", "added.txt");
  git(repo, "rm", "-q", "del.txt");
  const files = ["bin", "latin", "moved.txt", "only.txt", "added.txt"];
  const before = [index(), ...(await Promise.all(files.map(bytes)))];
  expect(await reason("bin")).toContain("바이너리");
  expect(await reason("latin")).toContain("UTF-8");
  expect(await reason("moved.txt")).toMatch(/이름을 바꾸|올린 새 파일/);
  expect(await reason("only.txt")).toContain("올린 변경만");
  expect(await reason("added.txt")).toContain("올린 새 파일");
  expect(await reason("del.txt")).not.toBe("");
  for (const f of [...files, "del.txt"]) await expect(discardHunk(repo, { path: f, hunk: 0, rev: "x" })).rejects.toThrow();
  expect([index(), ...(await Promise.all(files.map(bytes)))]).toEqual(before);
  await expect(lstat(at("del.txt"))).rejects.toThrow();
});

test("필터가 걸린 파일은 거부한다", async () => {
  await put(".gitattributes", "*.bin filter=lfs\n");
  await put("a.bin", "a\n");
  commit();
  await put("a.bin", "b\n");
  expect(await reason("a.bin")).toContain("필터");
});

test("충돌이 난 파일은 거부한다", async () => {
  await put("a.txt", "a\n");
  commit();
  git(repo, "switch", "-q", "-c", "side");
  await put("a.txt", "side\n");
  commit();
  git(repo, "switch", "-q", "main");
  await put("a.txt", "main\n");
  commit();
  expect(() => git(repo, "merge", "side")).toThrow();
  const before = await read("a.txt");
  expect(await reason("a.txt")).toContain("충돌");
  expect(await read("a.txt")).toBe(before);
});

test("심볼릭 링크(작업 파일·HEAD·상위 폴더)와 하드 링크는 거부하고 밖의 파일은 그대로다", async () => {
  const outside = path.join(tmp, "outside.txt");
  await writeFile(outside, "밖\n");
  await put("file.txt", "a\n");
  await symlink("file.txt", at("ln"));
  await put("dir/in.txt", "a\n");
  commit();
  await rm(at("file.txt"));
  await symlink(outside, at("file.txt"));
  await rm(at("ln"));
  await put("ln", "보통 파일\n");
  expect(await reason("file.txt")).toContain("심볼릭 링크");
  expect(await reason("ln")).toContain("심볼릭 링크");
  await expect(discardHunk(repo, { path: "file.txt", hunk: 0, rev: "x" })).rejects.toThrow("심볼릭 링크");
  expect(await readlink(at("file.txt"))).toBe(outside);

  await mkdir(path.join(tmp, "elsewhere"));
  await writeFile(path.join(tmp, "elsewhere/in.txt"), "밖의 것\n");
  await rm(at("dir"), { recursive: true });
  await symlink(path.join(tmp, "elsewhere"), at("dir"));
  expect(await reason("dir/in.txt")).toContain("링크를 거치는");
  await expect(discardHunk(repo, { path: "dir/in.txt", hunk: 0, rev: "x" })).rejects.toThrow("링크를 거치는");
  expect(await readFile(path.join(tmp, "elsewhere/in.txt"), "utf8")).toBe("밖의 것\n");

  await put("hard.txt", "a\n");
  git(repo, "add", "hard.txt");
  git(repo, "commit", "-m", "h");
  await link(at("hard.txt"), path.join(tmp, "hard-outside"));
  await writeFile(at("hard.txt"), "b\n");
  expect(await reason("hard.txt")).toContain("하드 링크");
  expect(await readFile(outside, "utf8")).toBe("밖\n");
});

test("저장소 밖·절대 경로·.git 안은 거부한다", async () => {
  await put("a.txt", "a\n");
  commit();
  await writeFile(path.join(tmp, "victim"), "v\n");
  for (const file of ["../victim", path.join(tmp, "victim"), "a/../../victim", ".git/config", ".GIT/config", ""]) {
    expect(await reason(file)).toMatch(/저장소 밖|\.git/);
    await expect(discardHunk(repo, { path: file, hunk: 0, rev: "x" })).rejects.toThrow(/저장소 밖|\.git/);
  }
  expect(await readFile(path.join(tmp, "victim"), "utf8")).toBe("v\n");
});

test("첫 커밋 전의 새 파일도 삭제할 수 있다", async () => {
  await put("a.txt", "a\n");
  expect((await rev("a.txt")).kind).toBe("newFile");
});

test("diff를 읽는 사이에 파일이 바뀌면, 보인 diff와 같은 상태의 표를 준다", async () => {
  await put("a.txt", lines());
  commit();
  await put("a.txt", lines({ 2: "첫 수정" }));
  let reads = 0;
  const got = await diffWithDiscard(repo, "a.txt", async () => {
    if (++reads === 1) await put("a.txt", lines({ 2: "첫 수정", 25: "그사이 수정" }));
    return gitDiff(repo, "a.txt");
  });
  expect(JSON.stringify(got.diff)).toContain("그사이 수정");
  if (!("rev" in got.discard)) throw new Error(got.discard.reason);
  await discardHunk(repo, { path: "a.txt", hunk: 1, rev: got.discard.rev });
  expect(await read("a.txt")).toBe(lines({ 2: "첫 수정" }));
});

test("파일이 계속 바뀌면 버리기 표를 주지 않는다", async () => {
  await put("a.txt", lines());
  commit();
  await put("a.txt", lines({ 2: "0" }));
  let n = 0;
  const got = await diffWithDiscard(repo, "a.txt", async () => {
    await put("a.txt", lines({ 2: String(++n) }));
    return gitDiff(repo, "a.txt");
  });
  expect(got.discard).toEqual({ reason: "파일이 바뀌는 중입니다. 잠시 뒤에 다시 확인해 주세요" });
  expect(n).toBe(3);
});
