import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Goal, GoalStatus, Squad } from "../shared/protocol";
import { boardCards, PrCache, type BoardSources } from "./board";

const root = await mkdtemp(path.join(tmpdir(), "board-"));
const a = path.join(root, "a");
const b = path.join(root, "b");
const wt = path.join(root, "wt");
await Promise.all([mkdir(a), mkdir(b), mkdir(wt)]);
process.on("exit", () => void rm(root, { recursive: true, force: true }));

const goal = (id: string, status: GoalStatus, more: Partial<Goal> = {}) => ({ id, status, workspaceId: a, cwd: a, chatId: "main", text: id, autonomy: "ask-user", model: "m", step: 0, maxSteps: 1, costUsd: 0, log: [], createdAt: 1, updatedAt: 2, ...more }) as Goal;
const squad = (merged: boolean) => ({ id: "s", workspaceId: b, text: "분업", status: "done", costUsd: 0, maxParallel: 3, createdAt: 1, updatedAt: 2, tasks: [{ id: "t", name: "one", text: "하나", goalId: "task", status: "done", ...(merged ? { merged: { into: "main", commit: "c", tree: "t" } } : {}) }] }) as unknown as Squad;
const cards = (src: Partial<BoardSources>) => boardCards({ goals: [], squads: [], compares: {}, projects: [], ...src });
const columns = async (src: Partial<BoardSources>) => Object.fromEntries((await cards(src)).map((c) => [c.id, c.column]));

test("상태별 열: 직접 시작해 끝난 목표는 합친 기록이 없어 끝에 둔다", async () => {
  const statuses: GoalStatus[] = ["scheduled", "running", "deciding", "waiting-user", "paused", "done", "stopped", "failed"];
  const goals = statuses.map((s) => goal(s, s, s === "done" ? { cwd: wt } : {}));
  expect(await columns({ goals })).toEqual({ scheduled: "scheduled", running: "running", deciding: "running", "waiting-user": "waiting", paused: "waiting", done: "done", stopped: "done", failed: "done" });
});

test("비서 목표와 분업 하위 작업은 합치기 전까지 검토, 합치면 끝. 여러 프로젝트의 이름을 싣는다", async () => {
  const goals = [goal("chief", "done", { chatId: "chief-1", cwd: wt }), goal("task", "done", { workspaceId: b, cwd: wt })];
  const projects = [{ id: "1", name: "가게", path: a, description: "", lastUsedAt: 0 }];
  const before = await cards({ goals, projects, squads: [squad(false)], compares: { chief: { target: "가게 · x", status: "done" } } });
  expect(before.map((c) => [c.id, c.column, c.project, c.review?.kind])).toEqual([["chief", "review", "가게", "chief"], ["task", "review", "b", "squad"]]);
  expect(await columns({ goals, squads: [squad(true)], compares: { chief: { target: "x", status: "done", merged: { into: "main", commit: "c", tree: "t" } } } })).toEqual({ chief: "done", task: "done" });
});

test("상태가 바뀌면 열이 옮겨지고, 폴더가 없어진 프로젝트는 표시하며 PR을 묻지 않는다", async () => {
  const asked: string[] = [];
  const pr = (cwd: string) => (asked.push(cwd), undefined);
  const g = goal("g", "running");
  expect((await cards({ goals: [g], pr }))[0]!.column).toBe("running");
  expect((await cards({ goals: [{ ...g, status: "waiting-user", question: "어느 쪽?" }], pr }))[0]).toMatchObject({ column: "waiting", doing: "어느 쪽?" });
  asked.length = 0;
  const [gone] = await cards({ goals: [goal("gone", "running", { workspaceId: path.join(root, "no"), cwd: path.join(root, "no") })], pr });
  expect([gone!.missing, asked]).toEqual([true, []]);
  // 프로젝트 폴더에서 끝난 목표는 지금 가지의 PR을 붙이지 않는다.
  await cards({ goals: [goal("old", "done")], pr });
  expect(asked).toEqual([]);
});

test("시작 전 분업은 분업 카드 하나로 보인다", async () => {
  const s = { ...squad(false), status: "awaiting-approval", tasks: [] } as Squad;
  expect(await cards({ squads: [s] })).toMatchObject([{ id: "s", column: "waiting", title: "분업 · 분업", doing: "시작 승인 대기" }]);
});

test("PR은 동시에 3개까지 묻고 잠시 기억한다. gh가 실패해도 카드는 그대로다", async () => {
  let active = 0;
  let most = 0;
  let calls = 0;
  let now = 0;
  const release: (() => void)[] = [];
  const cache = new PrCache(
    async (cwd) => {
      calls++;
      most = Math.max(most, ++active);
      await new Promise<void>((r) => release.push(r));
      active--;
      if (cwd === "/bad") throw new Error("gh 없음");
      return { pr: { number: 7, title: "t", url: "https://x/7", state: "OPEN", checks: [{ name: "ci", state: "fail" as const }] } };
    },
    () => now,
  );
  const dirs = ["/bad", "/1", "/2", "/3", "/4"];
  for (const d of [...dirs, ...dirs]) expect(cache.peek(d)).toBeUndefined();
  while (release.length) {
    release.shift()!();
    await Bun.sleep(1);
  }
  expect([most, calls]).toEqual([3, 5]);
  expect(cache.peek("/1")).toEqual({ number: 7, url: "https://x/7", ci: "fail" });
  expect(cache.peek("/bad")).toBeUndefined();
  expect(calls).toBe(5);
  now = 60_000;
  cache.peek("/1");
  expect(calls).toBe(6);
  const [card] = await cards({ goals: [goal("g", "running")], pr: (d) => cache.peek(d) });
  expect(card).toMatchObject({ id: "g", column: "running" });
  expect(card).not.toHaveProperty("pr");
});

test("응답 중인 채팅은 진행 중에 보이고, 목표가 도는 채팅은 목표 카드만 보인다. worktree 채팅에는 PR을 묻는다", async () => {
  const chat = (chatId: string, cwd = a) => ({ workspaceId: a, chatId, project: "a", title: chatId, cwd, costUsd: 0.2, since: 5 });
  const asked: string[] = [];
  const out = await cards({ goals: [goal("g", "running", { chatId: "busy-goal" })], chats: [chat("busy-goal"), chat("free", wt)], pr: (cwd) => (asked.push(cwd), cwd === wt ? { number: 3, url: "https://x/3" } : undefined) });
  expect(out.map((c) => [c.id, c.column])).toEqual([["g", "running"], [`chat:${a}\nfree`, "running"]]);
  expect(out[1]).toMatchObject({ doing: "응답 중", costUsd: 0.2, createdAt: 5, pr: { number: 3 } });
});

test("보드가 닫혀 더 묻지 않는 폴더는 대기열에서 버린다", async () => {
  let now = 0;
  const looked: string[] = [];
  const release: (() => void)[] = [];
  const cache = new PrCache(
    async (cwd) => {
      looked.push(cwd);
      await new Promise<void>((r) => release.push(r));
      return { pr: null };
    },
    () => now,
  );
  for (const d of ["/1", "/2", "/3", "/4", "/5"]) cache.peek(d);
  now = 10_000;
  while (release.length) {
    release.shift()!();
    await Bun.sleep(1);
  }
  expect(looked).toEqual(["/1", "/2", "/3"]);
  // 다시 열면 다시 묻는다.
  cache.peek("/4");
  expect(looked.at(-1)).toBe("/4");
});
