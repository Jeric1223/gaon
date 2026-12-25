// push를 임시 폴더의 로컬 bare 저장소로만 확인한다. 실제 원격은 쓰지 않는다.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gitPush, pushArgs, redact } from "./ship";

// 사용자의 전역 git 설정(hooksPath·insteadOf·자격 도우미·push.default)이 섞이지 않게 한다.
const ISOLATE = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const before = Object.fromEntries(Object.keys(ISOLATE).map((k) => [k, process.env[k]]));
beforeAll(() => void Object.assign(process.env, ISOLATE));
afterAll(() => {
  for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
});

let tmp: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "ship-")));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const commit = async (dir: string, name: string) => {
  await writeFile(path.join(dir, name), `${name}\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-m", name);
  return git(dir, "rev-parse", "HEAD");
};
/** bare 저장소의 ref 해시. 없으면 null. */
const at = (bare: string, ref: string) => {
  try {
    return git(bare, "rev-parse", "--verify", "-q", `refs/heads/${ref}`);
  } catch {
    return null;
  }
};
/** 커밋 하나가 있는 작업 저장소(main)와, 그것을 올려 둔 bare 원격 origin. */
async function setup(branch = "main") {
  const bare = path.join(tmp, "origin.git");
  const work = path.join(tmp, "work");
  git(tmp, "init", "--bare", "-b", "main", bare);
  git(tmp, "init", "-b", "main", work);
  const first = await commit(work, "a");
  git(work, "remote", "add", "origin", bare);
  git(work, "push", "-q", "-u", "origin", "main");
  if (branch !== "main") git(work, "switch", "-q", "-c", branch);
  return { bare, work, first };
}
/** 다른 사람이 원격 가지를 앞서가게 한다. */
async function advance(bare: string, branch: string) {
  const other = path.join(tmp, "other");
  git(tmp, "clone", "-q", bare, other);
  git(other, "switch", "-q", branch);
  const hash = await commit(other, "theirs");
  // 가지 이름만 주면 "+topic"이 강제 refspec으로 읽힌다.
  git(other, "push", "-q", "origin", `refs/heads/${branch}:refs/heads/${branch}`);
  return hash;
}
const hook = async (work: string, body: string) => {
  const file = path.join(work, ".git", "hooks", "pre-push");
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
};

test("push 인자: 지정한 refspec 하나뿐이고 강제 옵션이 없다", () => {
  for (const branch of ["feat", "+feat", "-x", "main"]) {
    const args = pushArgs("origin", branch, true);
    expect(args).toEqual(["-c", "push.followTags=false", "push", "--no-follow-tags", "--recurse-submodules=no", "--set-upstream", "--", "origin", `refs/heads/${branch}:refs/heads/${branch}`]);
    expect(args.filter((a) => a === "-f" || a.startsWith("--force") || a === "--mirror" || a.startsWith("+"))).toEqual([]);
  }
  expect(pushArgs("origin", "feat", false)).not.toContain("--set-upstream");
});

test("upstream이 없으면 만들고, 원격의 해시가 로컬과 같다", async () => {
  const { bare, work } = await setup("feat/x");
  const head = await commit(work, "b");
  expect(await gitPush(work, { branch: "feat/x" })).toEqual({ remote: "origin", branch: "feat/x", upstreamSet: true });
  expect(at(bare, "feat/x")).toBe(head);
  expect(git(work, "rev-parse", "--abbrev-ref", "feat/x@{upstream}")).toBe("origin/feat/x");
  // 두 번째는 있는 upstream을 쓴다.
  const next = await commit(work, "c");
  expect(await gitPush(work, { branch: "feat/x" })).toEqual({ remote: "origin", branch: "feat/x" });
  expect(at(bare, "feat/x")).toBe(next);
});

test("upstream이 origin/main인 작업 가지를 push해도 원격 main은 그대로다", async () => {
  const { bare, work, first } = await setup();
  git(work, "switch", "-q", "-c", "work", "--track", "origin/main");
  // git 설정이 upstream으로 올리게 돼 있어도 같은 이름으로만 보낸다.
  git(work, "config", "push.default", "upstream");
  const head = await commit(work, "b");
  expect(await gitPush(work, { branch: "work" })).toEqual({ remote: "origin", branch: "work", upstream: "origin/main" });
  expect(at(bare, "main")).toBe(first);
  expect(at(bare, "work")).toBe(head);
  expect(git(work, "rev-parse", "--abbrev-ref", "work@{upstream}")).toBe("origin/main");
});

test("뒤처진 가지는 거부되고 원격 해시가 그대로다", async () => {
  const { bare, work } = await setup("feat");
  await gitPush(work, { branch: "feat" });
  const theirs = await advance(bare, "feat");
  await commit(work, "mine");
  await expect(gitPush(work, { branch: "feat" })).rejects.toThrow("앞서 있어 거부됐습니다");
  expect(at(bare, "feat")).toBe(theirs);
});

test("+로 시작하는 가지 이름도, 강제를 시키는 설정이 있어도 강제 push가 되지 않는다", async () => {
  const { bare, work } = await setup("+topic");
  await gitPush(work, { branch: "+topic" });
  const theirs = await advance(bare, "+topic");
  await commit(work, "mine");
  git(work, "config", "remote.origin.push", "+refs/heads/*:refs/heads/*");
  await expect(gitPush(work, { branch: "+topic" })).rejects.toThrow("거부됐습니다");
  expect(at(bare, "+topic")).toBe(theirs);
  // mirror 설정은 모든 ref를 덮는 push라 git이 refspec과 함께 받지 않는다.
  git(work, "config", "remote.origin.mirror", "true");
  await expect(gitPush(work, { branch: "+topic" })).rejects.toThrow();
  expect(at(bare, "+topic")).toBe(theirs);
});

test("followTags 설정이 있어도 태그는 올리지 않는다", async () => {
  const { bare, work } = await setup("feat");
  await commit(work, "b");
  git(work, "tag", "-a", "v1", "-m", "v1");
  git(work, "config", "push.followTags", "true");
  await gitPush(work, { branch: "feat" });
  expect(git(bare, "tag")).toBe("");
});

for (const name of ["main", "master", "Main"]) {
  test(`${name}: 확인이 없거나 확인한 이름이 다르면 원격이 그대로이고, 확인하면 올라간다`, async () => {
    const { bare, work } = await setup();
    // 원격 가지도 같은 이름으로 바꾼다. macOS처럼 대소문자를 구분하지 않는 곳에서 main → Main은 -M이어야 한다.
    if (name !== "main") {
      git(work, "branch", "-q", "-M", name);
      git(bare, "branch", "-M", "main", name);
    }
    const remoteBefore = at(bare, name);
    expect(remoteBefore).not.toBeNull();
    const head = await commit(work, "b");
    await expect(gitPush(work, { branch: name })).rejects.toThrow("확인이 필요합니다");
    await expect(gitPush(work, { branch: name, confirmed: "other" })).rejects.toThrow("확인이 필요합니다");
    expect(at(bare, name)).toBe(remoteBefore);
    await gitPush(work, { branch: name, confirmed: name });
    expect(at(bare, name)).toBe(head);
  });
}

test("확인 창을 띄운 뒤 가지가 바뀌면 거부한다(어느 쪽도 올라가지 않는다)", async () => {
  const { bare, work, first } = await setup();
  await commit(work, "b");
  git(work, "switch", "-q", "-c", "feat");
  await expect(gitPush(work, { branch: "main", confirmed: "main" })).rejects.toThrow("가지가 feat(으)로 바뀌었습니다");
  git(work, "switch", "-q", "main");
  await expect(gitPush(work, { branch: "feat" })).rejects.toThrow("바뀌었습니다");
  expect(at(bare, "main")).toBe(first);
  expect(at(bare, "feat")).toBeNull();
});

test("detached HEAD, 커밋 없는 저장소, 원격 없음은 이유를 알리고 올리지 않는다", async () => {
  const { bare, work, first } = await setup();
  git(work, "switch", "-q", "--detach");
  await expect(gitPush(work, { branch: "main" })).rejects.toThrow("분리된 HEAD");
  expect(at(bare, "main")).toBe(first);
  const empty = path.join(tmp, "empty");
  git(tmp, "init", "-b", "feat", empty);
  git(empty, "remote", "add", "origin", bare);
  await expect(gitPush(empty, { branch: "feat" })).rejects.toThrow("커밋이 없어");
  expect(at(bare, "feat")).toBeNull();
  git(work, "switch", "-q", "main");
  git(work, "remote", "remove", "origin");
  await expect(gitPush(work, { branch: "main", confirmed: "main" })).rejects.toThrow("원격 저장소가 없습니다");
});

test("원격 고르기: upstream → origin → 하나뿐인 것. 여럿이라 못 고르거나 설정이 다른 곳을 가리키면 올리지 않는다", async () => {
  const { bare, work } = await setup("feat");
  const fork = path.join(tmp, "fork.git");
  git(tmp, "init", "--bare", "-b", "main", fork);
  git(work, "remote", "add", "fork", fork);
  // 여럿이어도 origin이 있으면 origin.
  expect((await gitPush(work, { branch: "feat" })).remote).toBe("origin");
  git(work, "branch", "--unset-upstream");
  git(work, "config", "remote.pushDefault", "fork");
  await expect(gitPush(work, { branch: "feat" })).rejects.toThrow('"fork"에 올리게');
  git(work, "config", "--unset", "remote.pushDefault");
  git(work, "remote", "rename", "origin", "up");
  await expect(gitPush(work, { branch: "feat" })).rejects.toThrow("원격이 여럿(fork, up)");
  expect(at(fork, "feat")).toBeNull();
  git(work, "remote", "remove", "up");
  expect((await gitPush(work, { branch: "feat" })).remote).toBe("fork");
  expect(at(fork, "feat")).toBe(git(work, "rev-parse", "HEAD"));
  expect(at(bare, "feat")).not.toBeNull();
});

test("오류 문구에 원격 주소의 비밀번호·토큰이 보이지 않는다", async () => {
  const { work } = await setup("feat");
  // 1번 포트라 밖으로 나가지 않고 바로 거절된다.
  git(work, "remote", "set-url", "origin", "http://someone:s3cretPass@127.0.0.1:1/x.git?access_token=tok12345");
  await hook(work, 'echo "hook saw s3cretPass and ghp_abcdefgh123456" >&2; exit 1');
  const failed = await gitPush(work, { branch: "feat" }).then(() => "", (e: Error) => e.message);
  expect(failed).not.toBe("");
  for (const secret of ["s3cretPass", "tok12345", "abcdefgh123456"]) expect(failed).not.toContain(secret);
  expect(redact("fatal: unable to access 'https://u:p@ss@host/r.git/?token=abc'")).toBe("fatal: unable to access 'https://***@host/r.git/?token=***'");
});

test("인증을 묻지 않고 바로 실패한다(askpass도 부르지 않는다)", async () => {
  const { work } = await setup("feat");
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("no", { status: 401, headers: { "www-authenticate": 'Basic realm="x"' } }) });
  const marker = path.join(tmp, "asked");
  const askpass = path.join(tmp, "askpass.sh");
  await writeFile(askpass, `#!/bin/sh\ntouch '${marker}'\necho x\n`);
  await chmod(askpass, 0o755);
  const had = process.env.GIT_ASKPASS;
  process.env.GIT_ASKPASS = askpass;
  try {
    git(work, "remote", "set-url", "origin", `http://127.0.0.1:${server.port}/x.git`);
    git(work, "config", "core.askPass", askpass);
    await expect(gitPush(work, { branch: "feat" }, { timeout: 15_000 })).rejects.toThrow("인증에 실패했습니다");
    expect(existsSync(marker)).toBe(false);
  } finally {
    server.stop(true);
    if (had === undefined) delete process.env.GIT_ASKPASS;
    else process.env.GIT_ASKPASS = had;
  }
});

test("시간이 지나면 훅까지 끝내고 알린다", async () => {
  const { bare, work } = await setup("feat");
  const pid = path.join(tmp, "pid");
  await mkdir(path.dirname(pid), { recursive: true });
  await hook(work, `[ "$1" = warm ] && exit 0\necho $$ > '${pid}'; sleep 30`);
  // macOS는 새로 쓴 실행 파일의 첫 실행이 수백 ms(드물게 더) 걸린다. 그 시간이 제한 시간에 들어가면 훅이 시작하기도 전에 끝나 버린다.
  execFileSync(path.join(work, ".git", "hooks", "pre-push"), ["warm"]);
  const started = Date.now();
  await expect(gitPush(work, { branch: "feat" }, { timeout: 1500 })).rejects.toThrow("시간 초과");
  expect(Date.now() - started).toBeLessThan(10_000);
  expect(at(bare, "feat")).toBeNull();
  const hookPid = Number(await readFile(pid, "utf8"));
  await Bun.sleep(100);
  expect(() => process.kill(hookPid, 0)).toThrow();
});
