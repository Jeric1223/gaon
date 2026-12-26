// 실제 claude CLI + 가짜 API. claude가 설치돼 있어야 한다.
import { expect, test } from "bun:test";
import path from "node:path";
import { runIsolated } from "./fakeApi";

test("이어 연 세션의 첫 턴 비용: 기준을 알면 그 턴만, 모르면 누적 전체를 센다(0이 아니다)", async () => {
  const run = await runIsolated<{ first: number[]; known: number[]; unknown: number[] }>(path.join(import.meta.dirname, "cost.fixture.ts"));
  const one = run.first[0]!;
  expect(one).toBeGreaterThan(0);
  expect(run.known).toHaveLength(2);
  for (const c of [...run.first, ...run.known]) expect(c).toBeCloseTo(one, 9);
  // 앞의 5턴까지 담긴 누적값이 첫 턴의 몫이 되고, 그다음 턴부터는 다시 한 턴씩이다.
  expect(run.unknown[0]).toBeCloseTo(one * 6, 9);
  expect(run.unknown[1]).toBeCloseTo(one, 9);
}, 120_000);
