// 03의 7번: gh 없음·로그인 전·원격 없음·뒤처진 가지에서 각각 어떤 할 일이 나오는지.
// gh를 끼워 넣지 않고 실제 실행기를 쓴다. PATH에는 가짜 gh(또는 아무것도)와 진짜 git 폴더·/usr/bin·/bin만 둔다.
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ClientMsg, ServerMsg } from "../shared/protocol";
import { realGitDir } from "../scripts/realGit";
import { Connection } from "./connection";
import { ghError } from "./git/gh";
import { commit, featureRepo, git } from "./git/prFixture";

const PATH = process.env.PATH;
const SYSTEM = [...realGitDir(), "/usr/bin", "/bin"].join(":");
let repo: Awaited<ReturnType<typeof featureRepo>>;
const opened: Connection[] = [];
beforeEach(async () => void (repo = await featureRepo()));
afterEach(async () => {
  process.env.PATH = PATH;
  for (const c of opened.splice(0)) await c.close();
  await rm(repo.tmp, { recursive: true, force: true });
});
afterAll(() => void (process.env.PATH = PATH));

const noGh = () => void (process.env.PATH = SYSTEM);
/** stderr에 그대로 쓰고 실패하는 gh. */
async function failingGh(stderr: string, code = 1) {
  const bin = path.join(repo.tmp, "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(path.join(bin, "err"), stderr);
  await writeFile(path.join(bin, "gh"), `#!/bin/sh\ncat '${bin}/err' >&2\nexit ${code}\n`);
  await chmod(path.join(bin, "gh"), 0o755);
  process.env.PATH = `${bin}:${SYSTEM}`;
}
// gh가 실제로 내는 글(설치된 gh 실행 파일의 문자열에서 옮김).
const LOGGED_OUT = "To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.\n";
const UNKNOWN_HOST = "none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`\n";

const GH_MISSING = "gh가 설치돼 있지 않습니다. brew install gh 로 설치하고 gh auth login 으로 로그인하세요";
const GH_LOGIN = "gh에 로그인돼 있지 않습니다. 터미널에서 gh auth login 을 실행하세요";
const NO_REMOTE = "원격 저장소가 없습니다. 터미널에서 git remote add origin <주소>로 추가하세요";

async function open() {
  const sent: ServerMsg[] = [];
  const c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    startGateway: async () => {
      throw new Error("unused");
    },
    harness: { list: () => [], open: () => { throw new Error("unused"); } },
  });
  opened.push(c);
  await c.handle({ type: "workspace.open", dir: repo.work });
  const ask = async (msg: Record<string, unknown>) => {
    const from = sent.length;
    await c.handle({ workspaceId: repo.work, ...msg } as ClientMsg);
    return sent[from] as any;
  };
  return {
    /** Git 패널을 열 때 보이는 안내. */
    panel: async () => (await ask({ type: "git.pr" })).help as string | undefined,
    push: async () => (await ask({ type: "git.push", branch: "feat" })) as { done?: unknown; error?: string },
    draft: async () => (await ask({ type: "git.prDraft" })).error as string,
    create: async () => (await ask({ type: "git.prCreate", branch: "feat", base: "main", title: "t", body: "b" })).error as string,
    ci: async () => (await ask({ type: "git.ciLog" })).error as string,
    ciNote: async () => (await ask({ type: "git.ciLog" })).result.checks[0].note as string,
    comments: async () => (await ask({ type: "git.prComments" })).error as string,
  };
}
const READ_FAILED = "리뷰 코멘트를 읽지 못했습니다: ";

test("gh 없음: 패널·PR 초안·PR 만들기·CI 로그·리뷰 코멘트가 설치 안내를 준다. push는 된다", async () => {
  noGh();
  const app = await open();
  expect(await app.panel()).toBe(GH_MISSING);
  expect(await app.draft()).toBe(GH_MISSING);
  expect(await app.create()).toBe(GH_MISSING);
  expect(await app.ci()).toBe(GH_MISSING);
  expect(await app.comments()).toBe(READ_FAILED + GH_MISSING);
  expect((await app.push()).done).toBeDefined();
});

test("로그인 전: 패널·PR 초안·PR 만들기·CI 로그·리뷰 코멘트가 gh auth login을 안내한다", async () => {
  await failingGh(LOGGED_OUT, 4);
  const app = await open();
  expect(await app.panel()).toBe(GH_LOGIN);
  expect(await app.draft()).toBe(GH_LOGIN);
  expect(await app.create()).toBe(GH_LOGIN);
  expect(await app.ci()).toBe(GH_LOGIN);
  expect(await app.comments()).toBe(READ_FAILED + GH_LOGIN);
});

test("원격 없음: 패널·push·PR 초안·PR 만들기·CI 로그·리뷰 코멘트가 원격 추가를 안내한다", async () => {
  git(repo.work, "remote", "remove", "origin");
  await failingGh("no git remotes found\n");
  const app = await open();
  expect(await app.panel()).toBe(NO_REMOTE);
  expect((await app.push()).error).toBe(NO_REMOTE);
  expect(await app.draft()).toBe(NO_REMOTE);
  expect(await app.create()).toBe(NO_REMOTE);
  expect(await app.ci()).toBe(NO_REMOTE);
  expect(await app.comments()).toBe(READ_FAILED + NO_REMOTE);
  // gh까지 없어도 먼저 할 일은 원격이다.
  noGh();
  expect(await app.panel()).toBe(NO_REMOTE);
});

test("GitHub가 아닌 원격은 로그인 문제로 안내하지 않는다", async () => {
  await failingGh(UNKNOWN_HOST);
  const app = await open();
  expect(await app.panel()).toBeUndefined();
  for (const message of [await app.draft(), await app.comments()]) {
    expect(message).toContain("원격이 gh가 아는 GitHub 주소가 아닙니다");
    expect(message).not.toContain("로그인돼 있지 않습니다");
  }
});

test("PR이 없을 뿐이면 패널에 안내를 띄우지 않는다", async () => {
  await failingGh('no pull requests found for branch "feat"\n');
  expect(await (await open()).panel()).toBeUndefined();
});

/** 다른 곳에서 원격 feat에 커밋을 올리고, 작업 저장소는 받아만 둔다. */
async function fallBehind() {
  const other = path.join(repo.tmp, "other");
  git(repo.tmp, "clone", "-q", repo.bare, other);
  git(other, "switch", "-q", "feat");
  await commit(other, "theirs");
  git(other, "push", "-q", "origin", "refs/heads/feat:refs/heads/feat");
  git(repo.work, "fetch", "-q");
}
const fakeRepoView = async () => {
  await failingGh("");
  await writeFile(path.join(repo.tmp, "bin", "gh"), `#!/bin/sh\necho '{"defaultBranchRef":{"name":"main"}}'\n`);
};

for (const [name, mine] of [["뒤처지기만 한", false], ["갈라진", true]] as const) {
  test(`${name} 가지: push와 PR이 pull --rebase를 안내하고 원격은 그대로다`, async () => {
    await fallBehind();
    if (mine) await commit(repo.work, "mine");
    await fakeRepoView();
    const theirs = git(repo.bare, "rev-parse", "refs/heads/feat");
    const app = await open();
    expect((await app.push()).error).toBe("origin/feat가 앞서 있어 거부됐습니다. 터미널에서 git pull --rebase origin feat로 받은 뒤 다시 push하세요");
    const pr = "origin/feat가 앞서 있습니다. 터미널에서 git pull --rebase origin feat로 받고 Push한 뒤 PR을 만드세요";
    expect(await app.draft()).toBe(pr);
    expect(await app.create()).toBe(pr);
    expect(git(repo.bare, "rev-parse", "refs/heads/feat")).toBe(theirs);
  });
}

test("안내에 섞인 원격 비밀번호·토큰을 가린다(gh가 그대로 되뱉어도)", async () => {
  git(repo.work, "remote", "set-url", "--push", "origin", "https://u:s3cretPass@example.invalid/x.git");
  await failingGh("HTTP 500 for https://u:s3cretPass@example.invalid/x.git pw=s3cretPass ghp_abcdefgh123456\n");
  const app = await open();
  for (const message of [await app.draft(), await app.create(), await app.comments()]) {
    expect(message).toContain("HTTP 500");
    expect(message).not.toContain("s3cretPass");
    expect(message).not.toContain("abcdefgh123456");
  }
  expect((await app.panel()) ?? "").toBe("");
});

test("CI 로그의 못 읽은 이유에서도 원격 비밀번호를 가린다", async () => {
  git(repo.work, "remote", "set-url", "--push", "origin", "https://u:s3cretPass@example.invalid/x.git");
  await failingGh("");
  const view = JSON.stringify({ number: 7, title: "t", url: "https://github.com/a/b/pull/7", state: "OPEN", statusCheckRollup: [{ __typename: "CheckRun", name: "t", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/a/b/actions/runs/1/job/1" }] });
  await writeFile(path.join(repo.tmp, "bin", "gh"), `#!/bin/sh\n[ "$1" = pr ] && { echo '${view}'; exit 0; }\necho 'boom pw=s3cretPass' >&2\nexit 1\n`);
  const { ciNote } = await open();
  const note = await ciNote();
  expect(note).toContain("boom");
  expect(note).not.toContain("s3cretPass");
});

test("긴 출력은 가린 뒤에 자른다(잘린 비밀번호 조각이 남지 않는다)", () => {
  // 끝 2000자만 남기면 비밀번호 한가운데가 잘리는 길이.
  const message = ghError(new Error(`${"x".repeat(50)}s3cretPass${"y".repeat(1995)}`), ["s3cretPass"]);
  expect(message).not.toContain("tPass");
});
