import { afterEach, beforeEach, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { ciFailure, tail } from "./ciLog";
import { fakeGh, featureRepo, URL } from "./prFixture";

let repo: Awaited<ReturnType<typeof featureRepo>>;
beforeEach(async () => void (repo = await featureRepo()));
afterEach(() => rm(repo.tmp, { recursive: true, force: true }));

const job = (n: number) => `https://github.com/a/b/actions/runs/1/job/${n}`;
const check = (name: string, url: string, conclusion = "FAILURE") => ({ __typename: "CheckRun", name, status: "COMPLETED", conclusion, detailsUrl: url });
const view = (checks: unknown[]) => JSON.stringify({ number: 7, title: "t", url: URL, state: "OPEN", statusCheckRollup: checks });
const lines = (n: number) => Array.from({ length: n }, (_, i) => `줄 ${i}`).join("\n");

test("실패한 체크의 job 로그 끝 200줄만 읽는다. 통과한 체크와 Actions가 아닌 체크의 로그는 읽지 않는다", async () => {
  const fake = fakeGh((a) =>
    a[0] === "pr" ? view([check("test", job(11)), check("lint", job(12), "SUCCESS"), { __typename: "StatusContext", context: "외부", state: "FAILURE", targetUrl: "https://ci.example.com/1" }]) : a[0] === "run" ? lines(500) : undefined,
  );
  const r = await ciFailure(repo.work, fake.gh);
  expect(fake.calls.filter((c) => c.args[0] === "run").map((c) => c.args)).toEqual([["run", "view", "--job", "11", "--log-failed"]]);
  expect(r.number).toBe(7);
  expect(r.checks[0]!.log!.split("\n")).toEqual(lines(500).split("\n").slice(-200));
  expect(r.checks[1]).toEqual({ name: "외부", url: "https://ci.example.com/1", note: expect.stringContaining("Actions가 아니라") });
});

test("여러 개면 합쳐서 200줄·16KB 안이고, 넷째부터는 이름만", async () => {
  const fake = fakeGh((a) => (a[0] === "pr" ? view([1, 2, 3, 4].map((n) => check(`c${n}`, job(n)))) : a[0] === "run" ? "긴".repeat(100).concat("\n").repeat(1000) : undefined));
  const r = await ciFailure(repo.work, fake.gh);
  expect(r.checks).toHaveLength(3);
  expect(r.more).toEqual(["c4"]);
  expect(r.checks.reduce((n, c) => n + c.log!.length, 0)).toBeLessThanOrEqual(16 * 1024);
  expect(r.checks.reduce((n, c) => n + c.log!.split("\n").length, 0)).toBeLessThanOrEqual(200);
});

test("색 코드·제어 문자를 지우고 토큰을 가린다", async () => {
  expect(tail("\x1b[31mred\x1b[0m\r\nb\x07\u202ec\n", 10, 100)).toBe("red\nbc");
  const fake = fakeGh((a) => (a[0] === "pr" ? view([check("t", job(1))]) : a[0] === "run" ? "clone https://x:pw123456@github.com/a/b token ghs_abcdefgh123456" : undefined));
  expect((await ciFailure(repo.work, fake.gh)).checks[0]!.log).toBe("clone https://***@github.com/a/b token ghs_***");
});

test("이상한 주소는 job id로 쓰지 않고, 로그를 못 읽어도 이유를 남긴다", async () => {
  const bad = fakeGh((a) => (a[0] === "pr" ? view([check("a", "https://github.com/a/b/actions/runs/1/job/5x"), check("b", "https://evil.example/--repo=x")]) : undefined));
  await ciFailure(repo.work, bad.gh);
  expect(bad.calls.filter((c) => c.args[0] === "run")).toEqual([]);
  const failing = fakeGh((a) => (a[0] === "pr" ? view([check("t", job(1))]) : a[0] === "run" ? new Error("HTTP 410: log expired") : undefined));
  expect((await ciFailure(repo.work, failing.gh)).checks[0]!.note).toContain("log expired");
});

test("PR을 못 읽거나 실패한 체크가 없으면 알린다", async () => {
  await expect(ciFailure(repo.work, fakeGh().gh)).rejects.toThrow("PR을 읽지 못했습니다");
  await expect(ciFailure(repo.work, fakeGh((a) => (a[0] === "pr" ? view([check("t", job(1), "SUCCESS")]) : undefined)).gh)).rejects.toThrow("실패한 체크가 없습니다");
});
