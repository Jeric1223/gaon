// 03의 8번: 테스트는 가짜 gh로만 한다. 가짜를 끼워 넣지 않은 실행도 실제 gh에 닿지 않아야 한다.
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { NO_GH } from "../../scripts/noGh";
import { ghExec } from "./gh";
import { lookupPr } from "./pr";

test("기본 gh 실행기가 만나는 것은 늘 실패하는 가짜다", async () => {
  // 여기서 걸리면 아래의 실행은 하지 않는다(실제 gh를 부르지 않게).
  expect(Bun.which("gh", { PATH: process.env.PATH! })).toContain("/nogh/");
  expect(process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN).toBeUndefined();
  await expect(ghExec()(["auth", "status"], tmpdir())).rejects.toThrow(NO_GH);
  expect((await lookupPr(tmpdir())).pr).toBeNull();
});

test("https·ssh 원격에는 git이 닿지 않는다", () => {
  expect(process.env.GIT_ALLOW_PROTOCOL).toBe("file:http");
  // .invalid는 없는 주소라, 막지 못해도 밖에 닿지 않는다.
  for (const url of ["https://github.invalid/a/b.git", "git@github.invalid:a/b.git"])
    expect(() => execFileSync("git", ["ls-remote", url], { env: { ...process.env }, stdio: ["ignore", "ignore", "pipe"] })).toThrow("not allowed");
});
