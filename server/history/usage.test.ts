import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { localDay } from "../chief/limits";
import { aggregate, projectNamer, scanFile, topGoals, UsageReader } from "./usage";

let tmp: string, root: string, cache: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "usage-"));
  root = path.join(tmp, "projects");
  cache = path.join(tmp, "usage-cache.json");
  await mkdir(path.join(root, "-p"), { recursive: true });
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

// 오늘 0시 5분을 기준으로 둔다(자정을 넘기는 경우를 현지 시각으로 만든다).
const today = new Date(2026, 11, 31, 12).getTime();
const at = (daysAgo: number, hour = 10) => new Date(2026, 11, 31 - daysAgo, hour).getTime();
const stamp = (t: number) => new Date(t).toISOString();
const said = (t: number, cwd = "/work/app") => JSON.stringify({ type: "user", timestamp: stamp(t), cwd, message: { content: "비밀대화내용" } });
const used = (t: number, id: string, output = 5) => JSON.stringify({ type: "assistant", timestamp: stamp(t), message: { id, model: "opus", usage: { input_tokens: 1, output_tokens: output, cache_read_input_tokens: 2, cache_creation_input_tokens: 3 } } });
const cost = (total: number, start = 1, unknown = false, model = "opus") =>
  JSON.stringify({ type: "cost-state", totalCostUSD: total, startTime: start, hasUnknownModelCost: unknown, modelUsage: { [model]: { costUSD: total, inputTokens: total * 10, outputTokens: total * 100, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } });
const put = (name: string, ...lines: string[]) => writeFile(path.join(root, "-p", `${name}.jsonl`), lines.join("\n") + "\n");
const read = (days = 7, reader = new UsageReader(cache, () => root, () => today)) => reader.read({ days, projects: ["/work/app"] });
const dayCost = (r: Awaited<ReturnType<typeof read>>) => Object.fromEntries(r.daily.filter((d) => d.costUsd).map((d) => [d.name, d.costUsd]));

test("누적값은 늘어난 만큼만 더하고, 자정을 넘긴 세션은 날짜를 나눈다", async () => {
  await put("a", said(at(1, 23)), cost(2), said(new Date(2026, 11, 31, 0, 5).getTime()), cost(5), JSON.stringify({ type: "file-history-snapshot", snapshot: { timestamp: stamp(at(5)) } }), cost(5));
  const r = await read();
  expect(dayCost(r)).toEqual({ [localDay(at(1))]: 2, [localDay(today)]: 3 });
  expect(r.daily).toHaveLength(7);
  expect([r.costUsd, r.sessions, r.unknown]).toEqual([5, 1, 0]);
  expect(r.tokens).toEqual({ input: 50, output: 500, cacheRead: 0, cacheWrite: 0 });
  expect(r.projects.map((p) => [p.name, p.costUsd])).toEqual([["/work/app", 5]]);
  expect(r.models.map((m) => [m.name, m.costUsd])).toEqual([["opus", 5]]);
});

test("같은 startTime의 갈래 세션은 앞의 몫을 두 번 세지 않는다", async () => {
  await put("origin", said(at(2)), cost(3, 77));
  // 갈래: 원본의 줄을 옮겨 담고, 첫 cost-state에 원본의 비용이 들어 있다.
  await put("fork", said(at(2)), cost(3, 77), said(at(1)), cost(4, 77));
  await put("other", said(at(1)), cost(10, 88));
  const r = await read();
  expect(r.costUsd).toBe(14);
  expect(dayCost(r)).toEqual({ [localDay(at(2))]: 3, [localDay(at(1))]: 11 });
  expect(r.models[0]!.costUsd).toBe(14);
});

test("기간 밖의 몫은 빼되 그 누적값은 기준으로 쓴다", async () => {
  await put("a", said(at(40)), cost(8), said(at(1)), cost(9));
  expect((await read(7)).costUsd).toBe(1);
  expect((await read(90)).costUsd).toBe(9);
});

test("cost-state가 없는 세션은 비용 모름으로 세고, 같은 message.id의 토큰은 한 번만 센다", async () => {
  await put("a", said(at(1)), used(at(1), "m1", 4), used(at(1), "m1", 5));
  await put("b", said(at(1)), used(at(1), "m1", 5), used(at(1), "m2"));
  await put("c", said(at(1)), cost(1, 5, true));
  await put("empty", said(at(1)));
  const r = await read();
  expect([r.sessions, r.unknown, r.costUsd]).toEqual([3, 3, 1]);
  expect(r.tokens).toEqual({ input: 12, output: 110, cacheRead: 4, cacheWrite: 6 });
});

test("바뀐 파일만 다시 읽고, 캐시에는 대화 내용이 없고, 깨진 캐시는 다시 만든다", async () => {
  const scanned: string[] = [];
  const reader = new UsageReader(cache, () => root, () => today, (file, ...rest) => (scanned.push(path.basename(file)), scanFile(file, ...rest)));
  await put("a", said(at(1)), cost(1, 1));
  await put("b", said(at(1)), used(at(1), "m1"));
  await read(7, reader);
  expect(scanned).toEqual(["a.jsonl", "b.jsonl"]);
  await read(30, reader);
  expect(scanned).toHaveLength(2);
  await appendFile(path.join(root, "-p", "a.jsonl"), `${said(at(0))}\n${cost(4, 1)}\n`);
  expect((await read(7, reader)).costUsd).toBe(4);
  expect(scanned.slice(2)).toEqual(["a.jsonl"]);
  expect(await readFile(cache, "utf8")).not.toContain("비밀대화내용");

  for (const broken of ["{", JSON.stringify({ version: 1, files: { x: { size: "1" } } }), JSON.stringify({ version: 1, files: { x: { size: 1, mtimeMs: 1, last: 1, cwd: 5, states: [], messages: [] } } })]) {
    await writeFile(cache, broken);
    scanned.length = 0;
    expect((await read(7, reader)).costUsd).toBe(4);
    expect(scanned).toEqual(["a.jsonl", "b.jsonl"]);
  }
});

test("멈추면 읽기를 그만두고, 읽은 것은 저장해 둔다", async () => {
  await put("a", said(at(1)), cost(1, 1));
  await put("b", said(at(1)), cost(2, 2));
  const stop = new AbortController();
  const reader = new UsageReader(cache, () => root, () => today);
  await expect(reader.read({ days: 7, projects: [], signal: stop.signal, onProgress: (done) => done === 1 && stop.abort() })).rejects.toThrow();
  expect(Object.keys(JSON.parse(await readFile(cache, "utf8")).files).map((f) => path.basename(f))).toContain("a.jsonl");
});

test("worktree의 기록은 원래 프로젝트로 모은다", () => {
  const name = projectNamer(["/work/app", "/work/app/web"], "/home/.gaon/worktrees");
  expect(name("/home/.gaon/worktrees/app/fix")).toBe("/work/app");
  expect(name("/work/app/.claude/worktrees/x")).toBe("/work/app");
  expect(name("/work/app/web/src")).toBe("/work/app/web");
  expect(name("/else")).toBe("/else");
  expect(name(undefined)).toBe("알 수 없음");
});

test("목표는 기간 안에 움직인 것 중 비용이 큰 순서", () => {
  const goal = (id: string, costUsd: number, updatedAt: number) => ({ id, text: id, workspaceId: "/work/app", costUsd, updatedAt }) as Parameters<typeof topGoals>[0][number];
  expect(topGoals([goal("small", 1, at(1)), goal("old", 9, at(20)), goal("big", 2, at(1)), goal("free", 0, at(1))], 7, today).map((g) => g.id)).toEqual(["big", "small"]);
});

test("빈 기록", () => {
  expect(aggregate([], 7, today, () => "p")).toMatchObject({ costUsd: 0, sessions: 0, unknown: 0, projects: [], models: [] });
});
