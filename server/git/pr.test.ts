import { expect, test } from "bun:test";
import { gitPr } from "./pr";

const pr = { number: 12, title: "로그인 고치기", url: "https://github.com/a/b/pull/12", state: "OPEN" };

test("gh pr view 결과를 돌려준다", async () => {
  const calls: string[][] = [];
  expect(await gitPr("/repo", async (args, cwd) => (calls.push([cwd, ...args]), JSON.stringify(pr)))).toEqual({ ...pr, checks: [] });
  expect(calls).toEqual([["/repo", "pr", "view", "--json", "number,title,url,state,statusCheckRollup"]]);
});

test("PR이 없거나 gh를 못 쓰면 null", async () => {
  expect(await gitPr("/repo", async () => { throw new Error("no pull requests found"); })).toBeNull();
});

test("https가 아닌 주소는 링크로 쓰지 않는다", async () => {
  expect(await gitPr("/repo", async () => JSON.stringify({ ...pr, url: "javascript:alert(1)" }))).toBeNull();
});

test("CI 체크: CheckRun·StatusContext를 한 모양(통과·실패·진행 중·건너뜀)으로, https 주소만 링크", async () => {
  const rollup = [
    { __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://github.com/a/b/actions/runs/1" },
    { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "javascript:alert(1)" },
    { __typename: "CheckRun", name: "build", status: "IN_PROGRESS", conclusion: "", detailsUrl: "https://github.com/a/b/actions/runs/2" },
    { __typename: "CheckRun", name: "label", status: "COMPLETED", conclusion: "SKIPPED" },
    { __typename: "CheckRun", name: "deploy", status: "COMPLETED", conclusion: "TIMED_OUT" },
    { __typename: "StatusContext", context: "ci/circle", state: "PENDING", targetUrl: "https://circleci.com/x" },
    { __typename: "StatusContext", context: "ci/old", state: "ERROR" },
  ];
  const got = await gitPr("/repo", async () => JSON.stringify({ ...pr, statusCheckRollup: rollup }));
  expect(got?.checks).toEqual([
    { name: "test", state: "pass", url: "https://github.com/a/b/actions/runs/1" },
    { name: "lint", state: "fail" },
    { name: "build", state: "pending", url: "https://github.com/a/b/actions/runs/2" },
    { name: "label", state: "skip" },
    { name: "deploy", state: "fail" },
    { name: "ci/circle", state: "pending", url: "https://circleci.com/x" },
    { name: "ci/old", state: "fail" },
  ]);
});
