import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Goal, ServerMsg } from "../shared/protocol";
import { Connection } from "./connection";
import { GoalStore } from "./goal/store";

// chat.ready가 알려 주는 것: 직접 고른 가지의 worktree, 끝나지 않은 목표. 임시 저장소만 쓴다.
let c: Connection | undefined;
const made: string[] = [];
afterEach(async () => {
  await c?.close();
  await Promise.all(made.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" });
const tmp = async (prefix: string) => {
  const d = await realpath(await mkdtemp(path.join(tmpdir(), prefix)));
  made.push(d);
  return d;
};

test("고른 가지의 worktree는 untrusted, 끝나지 않은 목표가 있는 채팅은 hasGoal", async () => {
  const dir = await tmp("ready-repo-");
  git(dir, "init", "-q");
  await writeFile(path.join(dir, "a.txt"), "1\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "init");
  git(dir, "branch", "other");
  const goals = new GoalStore();
  await goals.put({ id: "g1", workspaceId: dir, chatId: "c2", cwd: dir, text: "할 일", autonomy: "ask-user", model: "sonnet", step: 0, maxSteps: 3, costUsd: 0, status: "paused", log: [], createdAt: 1, updatedAt: 1 } as Goal);
  const sent: ServerMsg[] = [];
  c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => ({ interrupt: async () => {}, close: async () => {} }) as never },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    goals,
    judge: (async () => {
      throw new Error("안 씀");
    }) as never,
    worktreeRoot: await tmp("ready-root-"),
  });
  await c.handle({ type: "workspace.open", dir });
  const ready = async (chatId: string, extra: { worktree?: string; branch?: string } = {}) => {
    await c!.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId, ...extra });
    return sent.find((m) => m.type === "chat.ready" && m.chatId === chatId) as Extract<ServerMsg, { type: "chat.ready" }>;
  };
  expect(await ready("c1", { worktree: "mine" })).not.toHaveProperty("untrusted");
  expect((await ready("c3", { worktree: "theirs", branch: "other" })).untrusted).toBe(true);
  expect((await ready("c2")).hasGoal).toBe(true);
  expect(await ready("c4")).not.toHaveProperty("hasGoal");
});
