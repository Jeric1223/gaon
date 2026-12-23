import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { runCheck } from "./verify";

test("종료 코드로 통과 여부를 정하고 출력의 끝을 준다", async () => {
  expect(await runCheck(tmpdir(), "echo ok", "/bin/sh")).toEqual({ ok: true, output: "ok" });
  const bad = await runCheck(tmpdir(), "echo out; echo err >&2; exit 3", "/bin/sh");
  expect(bad.ok).toBe(false);
  expect(bad.output).toContain("out");
  expect(bad.output).toContain("err");
});

test("출력이 길면 끝 4000자만 남기고, 시간이 넘으면 실패로 본다", async () => {
  const long = await runCheck(tmpdir(), "i=0; while [ $i -lt 2000 ]; do echo line$i; i=$((i+1)); done", "/bin/sh");
  expect(long.output.length).toBeLessThanOrEqual(4000);
  expect(long.output).toContain("line1999");
  const slow = await runCheck(tmpdir(), "sleep 5", "/bin/sh", 100);
  expect(slow.ok).toBe(false);
  expect(slow.output).toContain("시간");
});

test("중단 신호가 오면 셸이 띄운 자식까지 끝내고 실패로 본다", async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 100);
  const started = Date.now();
  const r = await runCheck(tmpdir(), "sleep 5; echo late", "/bin/sh", 600_000, stop.signal);
  expect(Date.now() - started).toBeLessThan(2000);
  expect(r.ok).toBe(false);
  expect(r.output).not.toContain("late");
});
