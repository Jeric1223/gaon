import { expect, spyOn, test } from "bun:test";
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

// TERM에 곧바로 죽으면 거둬지기 전(좀비)에 돌아오기 쉽다. 되풀이해 그 틈을 확인한다.
test("곧바로 죽는 손자도 거둬진 뒤에 돌아온다", async () => {
  for (let n = 0; n < 20; n++) {
    let pids: number[] = [];
    await withRun({ timeoutMs: 5000, prefix: PREFIX }, async (run) => {
      const child = run.spawn("/bin/sh", ["-c", "sleep 100 & echo $!; wait"]);
      const grandchild = await new Promise<number>((r) => child.stdout!.once("data", (d) => r(Number(String(d).trim()))));
      pids = [child.pid!, grandchild];
    });
    expect(pids.filter(alive)).toEqual([]);
  }
}, 30_000);

test("상한 안에 없어지지 않으면 임시 폴더는 지우고 실패로 알린다", async () => {
  const real = process.kill.bind(process);
  // 그룹이 끝내 없어지지 않는 것처럼 보이게 한다. 신호는 그대로 보낸다.
  const spy = spyOn(process, "kill").mockImplementation((pid, sig) => (pid < 0 && sig === 0 ? true : real(pid, sig)));
  let dir = "";
  try {
    const failing = withRun({ timeoutMs: 5000, prefix: PREFIX }, async (run) => {
      dir = run.dir;
      await family(run);
      throw new Error("일부러 실패");
    });
    await expect(failing).rejects.toThrow(/뒷정리 실패.*원래 오류: 일부러 실패/);
  } finally {
    spy.mockRestore();
  }
  expect(await exists(dir)).toBe(false);
}, 15_000);

test("거둬지지 않은 프로세스만 남아 EPERM이 오면 끝난 것으로 치지 않는다", async () => {
  const real = process.kill.bind(process);
  const spy = spyOn(process, "kill").mockImplementation((pid, sig) => {
    if (pid < 0 && sig === 0) throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    return real(pid, sig);
  });
  try {
    await expect(withRun({ timeoutMs: 5000, prefix: PREFIX }, family)).rejects.toThrow("뒷정리 실패");
  } finally {
    spy.mockRestore();
  }
}, 15_000);
