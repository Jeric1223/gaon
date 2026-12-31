// usage.stats: 기록을 읽어 집계를 보낸다. 폰에서는 쓸 수 없고, stop이면 결과를 보내지 않는다. 임시 폴더만 쓴다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ClientMsg, ServerMsg } from "../shared/protocol";
import { Connection } from "./connection";
import { GoalStore } from "./goal/store";
import { UsageReader } from "./history/usage";
import { Hub, type HubEvent } from "./phone/hub";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "conn-usage-"));
  await mkdir(path.join(tmp, "-p"));
  const at = new Date().toISOString();
  await writeFile(path.join(tmp, "-p", "a.jsonl"), [{ type: "user", timestamp: at, cwd: "/work/app" }, { type: "cost-state", totalCostUSD: 2, startTime: 1, modelUsage: { opus: { costUSD: 2, inputTokens: 1 } } }].map((l) => JSON.stringify(l)).join("\n") + "\n");
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

test("사용량 분석", async () => {
  const goals = new GoalStore();
  await goals.put({ id: "g", workspaceId: "/work/app", chatId: "c", cwd: "/work/app", text: "큰 목표", autonomy: "auto", model: "m", step: 0, maxSteps: 3, costUsd: 1.5, status: "done", log: [], createdAt: Date.now(), updatedAt: Date.now() });
  const sent: ServerMsg[] = [];
  const hub = new Hub();
  const events: HubEvent[] = [];
  hub.subscribe((e) => events.push(e));
  const c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => { throw new Error("안 씀"); } },
    startGateway: async () => { throw new Error("안 씀"); },
    goals,
    hub,
    usageReader: new UsageReader(undefined, () => tmp),
  });
  const before = events.length;
  const results = () => sent.flatMap((m) => (m.type === "usage.stats" && m.stats ? [m.stats] : []));
  const until = async (n: number) => {
    for (let i = 0; i < 400 && results().length < n; i++) await Bun.sleep(5);
  };

  await c.handle({ type: "usage.stats", days: 7 });
  await until(1);
  expect(results()[0]).toMatchObject({ days: 7, costUsd: 2, sessions: 1, unknown: 0, goals: [{ title: "큰 목표", costUsd: 1.5 }] });
  expect(events.length).toBe(before);
  expect(sent.find((m) => m.type === "usage.stats")).toEqual({ type: "usage.stats", days: 7, progress: { done: 0, total: 1 } });

  await c.handle({ type: "usage.stats", days: 7 });
  await c.handle({ type: "usage.stats.stop" });
  await Bun.sleep(100);
  expect(results()).toHaveLength(1);

  await c.handle({ type: "usage.stats", days: 8 } as unknown as ClientMsg);
  expect(sent.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("7·30·90") });
  await c.handle({ type: "usage.stats", days: 7 }, "phone");
  expect(sent.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("폰에서 쓸 수 없는") });
  await c.close();
});
