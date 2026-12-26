// 리뷰 코멘트 읽기. gh는 가짜이고 저장소는 임시 폴더다.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import type { GhRun } from "./gh";
import { prComments } from "./prComments";
import { fakeGh, featureRepo } from "./prFixture";

let repo: Awaited<ReturnType<typeof featureRepo>>;
beforeAll(async () => void (repo = await featureRepo()));
afterAll(() => rm(repo.tmp, { recursive: true, force: true }));

const TOKEN = `ghp_${"a".repeat(36)}`;
const reply = (view: object, lines: object[] = []) => fakeGh((a) => (a[0] === "api" ? JSON.stringify(lines) : JSON.stringify({ number: 7, reviews: [], comments: [], ...view })));

test("줄 코멘트·리뷰·PR 코멘트를 읽고 빈 본문은 뺀다. 읽기 명령만 부른다", async () => {
  const fake = reply(
    { reviews: [{ author: { login: "r" }, body: "", state: "APPROVED" }, { author: { login: "r2" }, body: "고쳐 주세요" }], comments: [{ author: { login: "c" }, body: "안녕" }] },
    [{ user: { login: "l" }, path: "src/한 글.ts", line: null, original_line: 3, body: "여기" }],
  );
  expect(await prComments(repo.work, fake.gh)).toEqual({
    number: 7,
    comments: [
      { id: 0, kind: "line", author: "l", path: "src/한 글.ts", line: 3, body: "여기" },
      { id: 1, kind: "review", author: "r2", body: "고쳐 주세요" },
      { id: 2, kind: "comment", author: "c", body: "안녕" },
    ],
  });
  expect(fake.calls.map((c) => c.args)).toEqual([
    ["pr", "view", "--json", "number,reviews,comments"],
    ["api", "repos/{owner}/{repo}/pulls/7/comments?per_page=100&sort=created&direction=desc"],
  ]);
});

test("코멘트가 없으면 빈 목록", async () => {
  expect(await prComments(repo.work, reply({}).gh)).toEqual({ number: 7, comments: [] });
});

test("본문·작성자·경로의 토큰을 가린다", async () => {
  const got = await prComments(repo.work, reply({}, [{ user: { login: TOKEN }, path: `a/${TOKEN}`, body: `키는 ${TOKEN}` }]).gh);
  expect(JSON.stringify(got)).not.toContain(TOKEN);
  expect(got.comments).toHaveLength(1);
});

test("긴 본문은 자르고, 한 쪽이 가득 차면 더 있다고 알린다", async () => {
  const many = Array.from({ length: 100 }, (_, i) => ({ user: { login: "l" }, body: i ? "짧음" : "가".repeat(5000) }));
  const got = await prComments(repo.work, reply({}, many).gh);
  expect(got.more).toBe(true);
  expect(got.comments).toHaveLength(100);
  expect(got.comments[0]).toMatchObject({ clipped: true, body: `${"가".repeat(2000)}…` });
  expect(got.comments[1]!.clipped).toBeUndefined();
  expect((await prComments(repo.work, reply({}, many.slice(1)).gh)).more).toBeUndefined();
});

const failing = (e: Error): GhRun => async () => {
  throw e;
};

test("gh가 없거나 로그인 전이면 할 일을 알려 준다", async () => {
  await expect(prComments(repo.work, failing(Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" })))).rejects.toThrow("brew install gh");
  await expect(prComments(repo.work, failing(new Error("To get started with GitHub CLI, please run:  gh auth login")))).rejects.toThrow("gh에 로그인돼 있지 않습니다");
});

test("읽기 실패와 형식이 다른 응답은 이유를 알리고 토큰을 가린다", async () => {
  const error = await prComments(repo.work, failing(new Error(`HTTP 500 token ${TOKEN}`))).catch((e: Error) => e.message);
  expect(error).toContain("리뷰 코멘트를 읽지 못했습니다");
  expect(error).not.toContain(TOKEN);
  for (const out of ["<html>", "{}"]) await expect(prComments(repo.work, fakeGh(() => out).gh)).rejects.toThrow("리뷰 코멘트를 읽지 못했습니다");
});
