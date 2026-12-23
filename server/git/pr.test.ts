import { expect, test } from "bun:test";
import { gitPr } from "./pr";

const pr = { number: 12, title: "로그인 고치기", url: "https://github.com/a/b/pull/12", state: "OPEN" };

test("gh pr view 결과를 돌려준다", async () => {
  const calls: string[][] = [];
  expect(await gitPr("/repo", async (args, cwd) => (calls.push([cwd, ...args]), JSON.stringify(pr)))).toEqual(pr);
  expect(calls).toEqual([["/repo", "pr", "view", "--json", "number,title,url,state"]]);
});

test("PR이 없거나 gh를 못 쓰면 null", async () => {
  expect(await gitPr("/repo", async () => { throw new Error("no pull requests found"); })).toBeNull();
});

test("https가 아닌 주소는 링크로 쓰지 않는다", async () => {
  expect(await gitPr("/repo", async () => JSON.stringify({ ...pr, url: "javascript:alert(1)" }))).toBeNull();
});
