import { expect, test } from "bun:test";
import { issueColumns } from "./issueBoard";

const card = (number: number, over: Partial<{ state: "open" | "closed"; labels: string[]; assignees: string[] }> = {}) => ({
  number, title: `이슈 ${number}`, url: `https://github.com/a/b/issues/${number}`, state: "open" as const, labels: [], assignees: [], ...over,
});

test("issueColumns: 열린 이슈는 담당자나 진행 라벨이 있으면 진행 중, 없으면 할 일. 닫힌 건 최근 20개만", () => {
  const closed = Array.from({ length: 25 }, (_, i) => card(100 + i, { state: "closed" }));
  const cols = issueColumns([
    card(1),
    card(2, { assignees: ["kim"] }),
    card(3, { labels: ["In Progress"] }),
    card(4, { labels: ["진행중"] }),
    card(5, { labels: ["doing"] }),
    card(6, { labels: ["bug"] }),
    ...closed,
  ]);
  expect(cols.todo.map((c) => c.number)).toEqual([1, 6]);
  expect(cols.doing.map((c) => c.number)).toEqual([2, 3, 4, 5]);
  expect(cols.done).toHaveLength(20);
  expect(cols.done[0]!.number).toBe(100);
});
