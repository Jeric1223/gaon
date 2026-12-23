import { expect, test } from "bun:test";
import { gitIssue } from "./pr";

const issue = { number: 12, title: "로그인 실패", body: "재현 방법", url: "https://github.com/a/b/issues/12" };

test("gh issue view 결과를 돌려준다", async () => {
  const calls: string[][] = [];
  expect(await gitIssue("/repo", 12, async (args, cwd) => (calls.push([cwd, ...args]), JSON.stringify(issue)))).toEqual(issue);
  expect(calls).toEqual([["/repo", "issue", "view", "12", "--json", "number,title,body,url"]]);
});

test("본문은 2000자까지만 담는다", async () => {
  const r = await gitIssue("/repo", 12, async () => JSON.stringify({ ...issue, body: "가".repeat(5000) }));
  expect(r!.body.length).toBe(2000);
});

test("이슈를 못 읽거나 번호가 이상하면 null", async () => {
  expect(await gitIssue("/repo", 12, async () => { throw new Error("not found"); })).toBeNull();
  let ran = false;
  expect(await gitIssue("/repo", -1, async () => ((ran = true), JSON.stringify(issue)))).toBeNull();
  expect(ran).toBe(false);
});
