import { expect, test } from "bun:test";
import { appStats, parsePs, treeUsage } from "./stats";

const PS = `    1     0   0.3  17344
  100     1  12.5  204800
  101   100   3.0  102400
  102   101   1.5   51200
  200     1  50.0  999999
`;

test("ps 출력을 pid·부모·CPU·메모리로 읽는다", () => {
  expect(parsePs(PS)[1]).toEqual({ pid: 100, ppid: 1, cpu: 12.5, rssKb: 204800 });
  expect(parsePs("깨진 줄\n")).toEqual([]);
});

test("뿌리 프로세스와 그 아래 자손만 더한다", () => {
  const u = treeUsage(parsePs(PS), 100);
  expect(u.cpu).toBeCloseTo(17);
  expect(u.memMb).toBe(350);
});

test("뿌리가 목록에 없으면 0", () => {
  expect(treeUsage(parsePs(PS), 999)).toEqual({ cpu: 0, memMb: 0 });
});

test("이 프로세스의 실제 사용량을 읽는다", async () => {
  const s = await appStats();
  expect(s.memMb).toBeGreaterThan(0);
});
