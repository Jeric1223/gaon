import { expect, test } from "bun:test";
import { gitIssue, gitIssues } from "./pr";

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

test("gitIssues: 이슈 목록(열림·닫힘)을 카드로 읽는다. 라벨·담당자는 이름만, https 주소가 아닌 건 뺀다", async () => {
  const calls: string[][] = [];
  const raw = [
    { number: 3, title: "검색 느림", state: "OPEN", labels: [{ name: "bug" }], assignees: [{ login: "kim" }], url: "https://github.com/a/b/issues/3" },
    { number: 2, title: "옛 일", state: "CLOSED", labels: [], assignees: [], url: "https://github.com/a/b/issues/2" },
    { number: 1, title: "이상한 주소", state: "OPEN", labels: [], assignees: [], url: "javascript:alert(1)" },
  ];
  const r = await gitIssues("/repo", async (args, cwd) => (calls.push([cwd, ...args]), JSON.stringify(raw)));
  expect(calls).toEqual([["/repo", "issue", "list", "--state", "all", "--limit", "100", "--json", "number,title,state,labels,assignees,url"]]);
  expect(r).toEqual([
    { number: 3, title: "검색 느림", state: "open", labels: ["bug"], assignees: ["kim"], url: "https://github.com/a/b/issues/3" },
    { number: 2, title: "옛 일", state: "closed", labels: [], assignees: [], url: "https://github.com/a/b/issues/2" },
  ]);
  expect(await gitIssues("/repo", async () => { throw new Error("gh 없음"); })).toBeNull();
});
