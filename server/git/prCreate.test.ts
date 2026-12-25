import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ghError, ghExec } from "./gh";
import { prCreate, prDraft } from "./prCreate";
import { commit, fakeGh, featureRepo, git, URL } from "./prFixture";

let repo: Awaited<ReturnType<typeof featureRepo>>;
beforeEach(async () => void (repo = await featureRepo()));
afterEach(() => rm(repo.tmp, { recursive: true, force: true }));

const want = { branch: "feat", base: "main", title: "로그인 고침", body: "본문\n둘째 줄", draft: false };

test("초안: 커밋과 diff를 AI에 주고, 만들지는 않는다", async () => {
  const fake = fakeGh();
  let given: { commits: string; diff: string } | undefined;
  const draft = await prDraft(repo.work, fake.gh, async (s) => ((given = s), { title: "AI 제목", body: "AI 본문" }));
  expect(draft).toEqual({ branch: "feat", base: "main", title: "AI 제목", body: "AI 본문", ai: true });
  expect(given!.commits).toContain("- login 추가");
  expect(given!.commits).not.toContain("base 추가");
  expect(given!.diff).toContain("+login 내용");
  expect(fake.creates()).toEqual([]);
});

test("초안: AI가 없거나 실패하면 커밋 제목과 파일 목록으로 채운다", async () => {
  for (const write of [undefined, async () => { throw new Error("quota"); }]) {
    const draft = await prDraft(repo.work, fakeGh().gh, write);
    expect(draft).toEqual({ branch: "feat", base: "main", title: "login 추가", body: "- login 추가\n\n바뀐 파일:\n- A login", ai: false });
  }
});

test("만들기: 고친 제목·본문 그대로, 본문은 표준 입력으로, --head와 --base를 지정한다", async () => {
  const fake = fakeGh();
  expect(await prCreate(repo.work, want, fake.gh)).toBe(URL);
  expect(fake.creates()).toEqual([{ args: ["pr", "create", "--title=로그인 고침", "--body-file", "-", "--head=feat", "--base=main"], input: "본문\n둘째 줄" }]);
  const drafted = fakeGh();
  await prCreate(repo.work, { ...want, title: "--web", draft: true }, drafted.gh);
  expect(drafted.creates()[0]!.args).toEqual(["pr", "create", "--title=--web", "--body-file", "-", "--head=feat", "--base=main", "--draft"]);
});

test("화면이 본 가지·기준과 다르거나 값이 이상하면 만들지 않는다", async () => {
  const fake = fakeGh();
  for (const [patch, reason] of [
    [{ branch: "other" }, "바뀌었습니다"],
    [{ base: "release" }, "바뀌었습니다"],
    [{ title: "  " }, "비었습니다"],
    [{ title: "a\nb" }, "한 줄"],
    [{ body: "x".repeat(65_537) }, "본문은"],
  ] as const)
    await expect(prCreate(repo.work, { ...want, ...patch }, fake.gh)).rejects.toThrow(reason);
  expect(fake.creates()).toEqual([]);
});

test("기본 가지에서, 올리지 않은 커밋이 있을 때, 앞선 커밋이 없을 때는 할 일을 알린다(스스로 push하지 않는다)", async () => {
  const fake = fakeGh();
  const remoteFeat = () => git(repo.bare, "rev-parse", "refs/heads/feat");
  const before = remoteFeat();
  await commit(repo.work, "more");
  await expect(prCreate(repo.work, want, fake.gh)).rejects.toThrow("먼저 Push");
  expect(remoteFeat()).toBe(before);
  git(repo.work, "switch", "-q", "main");
  await expect(prDraft(repo.work, fake.gh)).rejects.toThrow("main에서는 PR을 만들 수 없습니다");
  git(repo.work, "switch", "-q", "-c", "empty");
  git(repo.work, "push", "-q", "origin", "refs/heads/empty:refs/heads/empty");
  await expect(prDraft(repo.work, fake.gh)).rejects.toThrow("앞선 커밋이 없어");
  expect(fake.creates()).toEqual([]);
});

test("gh 없음·로그인 전은 할 일로 바꾸고, 오류의 토큰·원격 비밀번호는 가린다", async () => {
  const missing = Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" });
  await expect(prDraft(repo.work, fakeGh(() => missing).gh)).rejects.toThrow("gh가 설치돼 있지 않습니다");
  await expect(prDraft(repo.work, fakeGh(() => new Error("To get started with GitHub CLI, please run:  gh auth login")).gh)).rejects.toThrow("gh에 로그인돼 있지 않습니다");
  git(repo.work, "remote", "set-url", "--push", "origin", "https://u:s3cretPass@example.invalid/x.git");
  const leak = fakeGh((args) => (args[1] === "create" ? new Error("failed for s3cretPass with ghp_abcdefgh123456") : undefined));
  const message = await prCreate(repo.work, want, leak.gh).catch((e: Error) => e.message);
  expect(message).toContain("failed for");
  expect(message).not.toContain("s3cretPass");
  expect(message).not.toContain("abcdefgh123456");
});

test("기본 실행기: 인자·표준 입력·프롬프트 끄기, 시간 초과, gh 없음", async () => {
  const bin = path.join(repo.tmp, "bin");
  await mkdir(bin);
  const script = path.join(bin, "gh");
  await writeFile(script, `#!/bin/sh\nif [ "$1" = slow ]; then sleep 30; fi\necho "$GH_PROMPT_DISABLED|$*|$(cat)"\n`);
  await chmod(script, 0o755);
  const had = process.env.PATH;
  try {
    // 가짜만 보이게 하되 sh의 cat·sleep은 남긴다(실제 gh가 있는 곳은 뺀다).
    process.env.PATH = `${bin}:/bin`;
    expect(await ghExec()(["pr", "create", "a b"], repo.work, "본문")).toBe("1|pr create a b|본문\n");
    const started = Date.now();
    await expect(ghExec(500)(["slow"], repo.work)).rejects.toThrow("시간 초과");
    expect(Date.now() - started).toBeLessThan(10_000);
    process.env.PATH = path.join(repo.tmp, "nowhere");
    expect(await ghExec()(["x"], repo.work).catch(ghError)).toContain("gh가 설치돼 있지 않습니다");
  } finally {
    process.env.PATH = had;
  }
  expect(await readFile(script, "utf8")).toContain("GH_PROMPT_DISABLED");
});
