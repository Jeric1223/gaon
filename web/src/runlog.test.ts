import { expect, test } from "bun:test";
import type { RunSection, RunStep } from "../../shared/protocol";
import { analyze, filterRows, groupRows, rowsOf } from "./runlog";

const tool = (name: string, at?: number, end?: number, more: Partial<RunStep> = {}): RunStep => ({ kind: "tool", id: `${name}${at}`, name, ...(at === undefined ? {} : { at }), ...(end === undefined ? {} : { end, done: true }), waitKnown: true, ...more });
const run = (...steps: RunStep[]): RunSection => ({ steps });

test("겹친 도구 구간은 합쳐 세고, 대기는 도구 시간에서 뺀다. 턴 사이의 빈 시간은 세지 않는다", () => {
  const rows = rowsOf([run({ kind: "user", text: "a", at: 0 }, tool("Bash", 1000, 5000), tool("Read", 2000, 7000), tool("Bash", 6000, 10_000, { wait: { at: 6000, end: 9000 } }), { kind: "text", text: "끝", at: 11_000 }, { kind: "user", text: "b", at: 500_000 }, { kind: "text", text: "답", at: 502_000 })]);
  const a = analyze(rows);
  expect([a.total, a.toolMs, a.waitMs, a.restMs]).toEqual([13_000, 6000, 3000, 4000]);
  expect(a.commands).toBe(2);
  expect(a.slowest).toMatchObject({ name: "Read", ms: 5000 });
  expect(a.tools.map((s) => [s.from, s.to])).toEqual([[1000, 5000], [2000, 7000], [6000, 10_000]]);
  expect(a.waits.map((s) => [s.from, s.to])).toEqual([[6000, 9000]]);
});

test("시각이 한쪽이라도 없는 도구는 시간을 지어내지 않는다. 도는 중이면 지금까지로 센다", () => {
  const steps = [tool("Read", undefined, 3000, { orphan: true }), tool("Bash", 1000)];
  const done = analyze(rowsOf([run(...steps)]));
  expect([done.toolMs, done.slowest]).toEqual([0, undefined]);
  expect(analyze(rowsOf([run(...steps)]), 9000).toolMs).toBe(8000);
});

test("이어달리기 회차는 따로 턴이 된다", () => {
  const a = analyze(rowsOf([run(tool("Bash", 0, 1000)), run(tool("Bash", 60_000, 62_000))]));
  expect([a.total, a.toolMs]).toEqual([3000, 3000]);
});

test("같은 도구 3번 이상은 묶고 Bash는 묶지 않는다. 거르기는 종류와 글", () => {
  const rows = rowsOf([run(tool("Read", 1, 2), tool("Read", 2, 3), tool("Read", 3, 4), tool("Bash", 4, 5), tool("Bash", 5, 6), tool("Bash", 6, 7, { failed: true, input: { command: "찾을말" } }), { kind: "text", text: "Read를 마쳤다" })]);
  expect(groupRows(rows).map((g) => g.length)).toEqual([3, 1, 1, 1, 1]);
  expect(filterRows(rows, "failed", "")).toHaveLength(1);
  expect(filterRows(rows, "all", "찾을말")).toHaveLength(1);
  expect(filterRows(rows, "text", "read")).toHaveLength(1);
  expect(filterRows(rows, "tool", "")).toHaveLength(6);
});
