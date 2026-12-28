import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { access, chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Goal, ServerMsg } from "../shared/protocol";
import { Connection } from "./connection";
import { GoalStore } from "./goal/store";
import { pipePty } from "./terminal/pipePty";

// 오른쪽 클릭 삭제: 열린 탭을 닫고 지운다. 지울 수 없으면 아무 탭도 닫지 않는다. 임시 저장소만 쓴다.
let c: Connection | undefined;
const made: string[] = [];
afterEach(async () => {
  await c?.close();
  await Promise.all(made.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" });
const tmp = async (prefix: string) => {
  const d = await realpath(await mkdtemp(path.join(tmpdir(), prefix)));
  made.push(d);
  return d;
};

async function setup() {
  const dir = await tmp("wtr-repo-");
  git(dir, "init", "-q");
  await writeFile(path.join(dir, "a.txt"), "1\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "init");
  const sent: ServerMsg[] = [];
  const closed: string[] = [];
  const goals = new GoalStore();
  let release = () => {};
  const root = await tmp("wtr-root-");
  c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [],
      open: (o: { cwd: string }) =>
        ({
          async *send() {
            await new Promise<void>((r) => (release = r));
          },
          interrupt: async () => {},
          close: async () => void closed.push(o.cwd),
        }) as never,
    },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    goals,
    spawnPty: pipePty,
    worktreeRoot: root,
  });
  await c.handle({ type: "workspace.open", dir });
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c2", worktree: "wt1" });
  const wt = path.join(root, path.basename(dir), "wt1");
  const reply = () => sent.filter((m): m is Extract<ServerMsg, { type: "worktrees" }> => m.type === "worktrees").at(-1)!;
  const remove = async (close: { chats: string[]; terms: string[] }) => {
    await c!.handle({ type: "worktree.remove", workspaceId: dir, name: "wt1", close });
    return reply();
  };
  const exists = () => access(wt).then(() => true, () => false);
  return { c, dir, wt, sent, closed, goals, remove, exists, release: () => release() };
}

test("열린 채팅과 터미널을 닫고 지우며, 가지는 남는다", async () => {
  const t = await setup();
  // 채팅을 터미널로 보는 것과 같이 worktree 안에서 뜬 터미널.
  await t.c.handle({ type: "term.open", termId: "chat-t", workspaceId: t.dir, cols: 80, rows: 24, agent: { session: "11111111-1111-1111-1111-111111111111", chat: { chatId: "c3", worktree: "wt1" } } });
  const r = await t.remove({ chats: ["c2", "c3"], terms: ["chat-t"] });
  expect(r).toMatchObject({ removed: "wt1", list: [] });
  expect(r.error).toBeUndefined();
  expect(await t.exists()).toBe(false);
  expect(t.closed).toContain(t.wt);
  expect(git(t.dir, "branch", "--list", "gaon/wt1")).toContain("gaon/wt1");
});

test("닫으라고 알려 주지 않은 채팅이 있으면 지우지 않는다", async () => {
  const t = await setup();
  const r = await t.remove({ chats: [], terms: [] });
  expect(r).toMatchObject({ failed: "wt1", error: expect.stringContaining("채팅이 열려") });
  expect(t.closed).toEqual([]);
  expect(await t.exists()).toBe(true);
});

test("커밋 안 한 변경이 있으면 채팅을 닫지 않고 지우지 않는다", async () => {
  const t = await setup();
  await writeFile(path.join(t.wt, "new.txt"), "n\n");
  const r = await t.remove({ chats: ["c2"], terms: [] });
  expect(r.error).toContain("커밋하지 않은 변경");
  expect(t.closed).toEqual([]);
  expect(await t.exists()).toBe(true);
});

test("응답 중인 채팅이 있으면 닫지 않고 지우지 않는다", async () => {
  const t = await setup();
  const turn = t.c.handle({ type: "chat.send", workspaceId: t.dir, chatId: "c2", text: "해" });
  await Bun.sleep(20);
  const r = await t.remove({ chats: ["c2"], terms: [] });
  expect(r.error).toContain("응답 중");
  expect(t.closed).toEqual([]);
  expect(await t.exists()).toBe(true);
  t.release();
  await turn;
});

test("끝나지 않은 목표가 쓰는 worktree는 지우지 않고, 끝난 목표는 막지 않는다", async () => {
  const t = await setup();
  const goal: Goal = { id: "g", workspaceId: t.dir, chatId: "c2", cwd: t.wt, text: "t", autonomy: "ask-user", model: "sonnet", step: 0, maxSteps: 30, costUsd: 0, status: "paused", log: [], createdAt: 1, updatedAt: 1 };
  await t.goals.put(goal);
  const r = await t.remove({ chats: ["c2"], terms: [] });
  expect(r.error).toContain("끝나지 않은 목표");
  expect(t.closed).toEqual([]);
  await t.goals.put({ ...goal, status: "done" });
  expect(await t.remove({ chats: ["c2"], terms: [] })).toMatchObject({ removed: "wt1" });
});

test("잠긴 worktree는 닫기 전에 거부해 채팅이 남는다", async () => {
  const t = await setup();
  git(t.dir, "worktree", "lock", t.wt);
  const r = await t.remove({ chats: ["c2"], terms: [] });
  expect(r).toMatchObject({ failed: "wt1", error: expect.stringContaining("잠겨") });
  expect(t.closed).toEqual([]);
  expect(await t.exists()).toBe(true);
});

test("git이 거부하면(하위 모듈) 아무 탭도 닫지 않는다", async () => {
  const t = await setup();
  const sub = await tmp("wtr-sub-");
  git(sub, "init", "-q");
  git(sub, "commit", "-qm", "s", "--allow-empty");
  git(t.wt, "-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "sub");
  git(t.wt, "commit", "-qm", "sub");
  const r = await t.remove({ chats: ["c2"], terms: [] });
  expect(r.failed).toBe("wt1");
  expect(r.error).toContain("submodule");
  expect(t.closed).toEqual([]);
  expect(await t.exists()).toBe(true);
});

test("지우다 중간에 실패해 worktree가 아니게 되면 탭을 닫고 알린다", async () => {
  const t = await setup();
  await writeFile(path.join(t.dir, ".git", "info", "exclude"), "keep/\n");
  await mkdir(path.join(t.wt, "keep"));
  await writeFile(path.join(t.wt, "keep", "f"), "x");
  await chmod(path.join(t.wt, "keep"), 0o500);
  try {
    const r = await t.remove({ chats: ["c2"], terms: [] });
    expect(r.removed).toBe("wt1");
    expect(r.failed).toBeUndefined();
    expect(t.closed).toContain(t.wt);
    expect(t.sent.filter((m) => m.type === "error").at(-1)).toMatchObject({ message: expect.stringContaining("남았") });
  } finally {
    await chmod(path.join(t.wt, "keep"), 0o700);
  }
});
