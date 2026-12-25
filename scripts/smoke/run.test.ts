import { expect, test } from "bun:test";
import { stat } from "node:fs/promises";
import { type Run, withRun } from "./run";

const PREFIX = "/tmp/gaon-runtest-";
const exists = (p: string) => stat(p).then(() => true, () => false);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** SIGTERM을 무시하는 손자까지 띄우고 두 pid를 돌려준다. */
async function family(run: Run): Promise<number[]> {
  const child = run.spawn("/bin/sh", ["-c", `(trap '' TERM; while :; do sleep 0.1; done) & echo $!; wait`]);
  const grandchild = await new Promise<number>((r) => child.stdout!.once("data", (d) => r(Number(String(d).trim()))));
  return [child.pid!, grandchild];
}

async function expectCleaned(mode: "ok" | "fail" | "timeout") {
  let dir = "";
  let pids: number[] = [];
  const deferred: number[] = [];
  const result = withRun({ timeoutMs: mode === "timeout" ? 500 : 5000, prefix: PREFIX }, async (run) => {
    dir = run.dir;
    run.defer(() => deferred.push(1));
    run.defer(() => deferred.push(2));
    pids = await family(run);
    if (mode === "fail") throw new Error("일부러 실패");
    if (mode === "timeout") await new Promise(() => {});
    return "끝";
  });
  if (mode === "ok") expect(await result).toBe("끝");
  else await expect(result).rejects.toThrow(mode === "fail" ? "일부러 실패" : "시간 초과");
  expect(pids).toHaveLength(2);
  expect(pids.filter(alive)).toEqual([]);
  expect(await exists(dir)).toBe(false);
  expect(deferred).toEqual([2, 1]);
}

test("성공하면 손자 프로세스와 임시 폴더를 지운다", () => expectCleaned("ok"), 15_000);
test("실패해도 지우고 오류를 그대로 던진다", () => expectCleaned("fail"), 15_000);
test("시간 초과면 실패로 끝내고 지운다", () => expectCleaned("timeout"), 15_000);
test("여기서 띄우지 않은 프로세스는 건드리지 않는다", async () => {
  const other = Bun.spawn(["sleep", "5"]);
  await withRun({ timeoutMs: 5000, prefix: PREFIX }, family);
  expect(alive(other.pid)).toBe(true);
  other.kill();
}, 15_000);
