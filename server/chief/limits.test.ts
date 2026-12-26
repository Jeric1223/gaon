// 상한과 예약 금액. 시계를 바꿔 끼우고 파일은 임시 폴더에 둔다.
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Goal } from "../../shared/protocol";
import { GoalStore } from "../goal/store";
import { GoalLimits, localDay } from "./limits";

// bun test의 기본 시간대는 UTC라 현지 날짜와 UTC 날짜가 갈리는 시간대를 정한다.
const zone = process.env.TZ;
process.env.TZ = "Asia/Seoul";
afterAll(() => void (process.env.TZ = zone ?? "UTC"));

let dir: string;
let at: number;
const now = () => at;
beforeEach(async () => {
  process.env.TZ = "Asia/Seoul";
  dir = path.join(await mkdtemp(path.join(tmpdir(), "limits-")), "chief");
  at = new Date(2026, 11, 26, 23, 50).getTime();
});
afterEach(() => rm(path.dirname(dir), { recursive: true, force: true }));

const goal = (id: string, over: Partial<Goal> = {}): Goal => ({ id, workspaceId: "/w", chatId: id, cwd: "/w", text: "t", autonomy: "ask-user", model: "sonnet", step: 0, maxSteps: 30, costUsd: 0, status: "running", log: [], createdAt: 0, updatedAt: 0, ...over });
const make = async (maxConcurrent = 3, dailyUsd = 10) => {
  const l = new GoalLimits(dir, now);
  await l.setSettings({ maxConcurrent, dailyUsd });
  return l;
};

test("동시에 도는 수가 상한이면 막고, 바꾸는 곳을 알려 준다", async () => {
  const l = await make(2, 100);
  const two = [goal("a", { maxUsd: 1 }), goal("b", { status: "waiting-user", maxUsd: 1 })];
  expect(await l.refusal(two, goal("c", { maxUsd: 1 }))).toBe("동시에 도는 목표가 상한(2개)에 닿았습니다. 설정 → 비서에서 바꿀 수 있습니다");
  expect(await l.refusal(two.slice(1), goal("c", { maxUsd: 1 }))).toBeUndefined();
});

test("도는 목표의 남은 비용 상한을 잡아 두고, 끝남·중단·실패·일시정지·예약은 잡지 않는다", async () => {
  const l = await make(5, 10);
  const next = goal("n", { maxUsd: 4 });
  expect(await l.refusal([goal("a", { maxUsd: 8, costUsd: 1 })], next)).toContain("남은 금액($3)보다 이 목표의 비용 상한($4)");
  for (const status of ["done", "stopped", "failed", "paused", "scheduled"] as const) {
    expect(await l.refusal([goal("a", { maxUsd: 8, status })], next)).toBeUndefined();
  }
});

test("앱이 다시 켜지면 돌던 목표의 예약 금액이 남지 않는다", async () => {
  const file = path.join(path.dirname(dir), "goals.json");
  await new GoalStore(file).put(goal("a", { maxUsd: 10 }));
  const l = await make(1, 10);
  expect(await l.refusal(await new GoalStore(file).all(), goal("n", { maxUsd: 10 }))).toBeUndefined();
});

test("비용 상한이 없는 목표는 하루 상한을 동시 수로 나눈 몫을 잡는다", async () => {
  const l = await make(2, 10);
  await l.spend(6);
  // 남은 4에서 도는 목표의 몫 5를 빼면 남는 것이 없다.
  expect(await l.refusal([goal("a")], goal("n"))).toContain("남은 금액을 모두 잡고");
  expect(await l.refusal([], goal("n"))).toBeUndefined();
});

test("하루 비용은 현지 날짜로 세고, 자정이 지나면 다시 센다", async () => {
  const l = await make(3, 10);
  await l.spend(10);
  expect(await l.refusal([], goal("n"))).toBe("오늘 비용이 하루 상한($10)에 닿았습니다. 설정 → 비서에서 바꿀 수 있습니다");
  expect(await l.stopReason([goal("a")], goal("a"))).toContain("하루 비용 상한($10)");
  const before = localDay(at);
  at = new Date(2026, 11, 27, 0, 1).getTime();
  expect([before, localDay(at)]).toEqual(["2026-12-26", "2026-12-27"]);
  expect(await l.spentToday()).toBe(0);
  expect(await l.refusal([], goal("n"))).toBeUndefined();
  // 자정을 넘긴 목표는 남은 비용 상한(총 8 중 7 씀)만 오늘 몫으로 잡는다.
  expect(await l.refusal([goal("a", { maxUsd: 8, costUsd: 7 })], goal("n", { maxUsd: 9 }))).toBeUndefined();
  expect(await l.refusal([goal("a", { maxUsd: 8, costUsd: 7 })], goal("n", { maxUsd: 9.5 }))).toContain("남은 금액($9)");
});

test("설정과 장부는 다시 켜도 남고, 폴더 0700·파일 0600이다", async () => {
  const l = await make(4, 12);
  await l.spend(1.5);
  const again = new GoalLimits(dir, now);
  expect(await again.settings()).toEqual({ maxConcurrent: 4, dailyUsd: 12 });
  expect(await again.spentToday()).toBe(1.5);
  expect((await stat(dir)).mode & 0o777).toBe(0o700);
  for (const f of ["limits.json", "ledger.json"]) expect((await stat(path.join(dir, f))).mode & 0o777).toBe(0o600);
});

test("잘못된 설정값은 저장하지 않는다", async () => {
  const l = await make(3, 10);
  for (const bad of [{ maxConcurrent: 0, dailyUsd: 1 }, { maxConcurrent: 1.5, dailyUsd: 1 }, { maxConcurrent: 21, dailyUsd: 1 }, { maxConcurrent: 1, dailyUsd: 0 }, { maxConcurrent: 1, dailyUsd: -1 }, { maxConcurrent: 1, dailyUsd: NaN }, { maxConcurrent: 1, dailyUsd: Infinity }, { maxConcurrent: "1", dailyUsd: 1 }, {}, null]) {
    await expect(l.setSettings(bad)).rejects.toThrow();
  }
  expect(await l.settings()).toEqual({ maxConcurrent: 3, dailyUsd: 10 });
});

test("장부를 읽지 못하면 시작하지 않고, 파일을 덮어쓰지 않는다", async () => {
  await make();
  const file = path.join(dir, "ledger.json");
  for (const broken of ["{", "[1]", '{"2026-12-26":"많음"}', '{"2026-12-26":-5}']) {
    await writeFile(file, broken);
    const l = new GoalLimits(dir, now);
    expect(await l.refusal([], goal("n"))).toContain("비용 기록을 읽지 못해");
    expect(await l.stopReason([goal("a")], goal("a"))).toContain("비용 기록을 읽지 못해");
    await l.spend(1);
    expect(await readFile(file, "utf8")).toBe(broken);
  }
});

test("장부를 쓰지 못하면 그 뒤로 시작하지 않는다", async () => {
  const l = await make();
  await chmod(dir, 0o500);
  try {
    await l.spend(1);
    expect(await l.refusal([], goal("n"))).toContain("비용을 기록하지 못해");
  } finally {
    await chmod(dir, 0o700);
  }
});
