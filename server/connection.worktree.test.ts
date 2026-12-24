import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ServerMsg } from "../shared/protocol";
import { Connection } from "./connection";

let c: Connection | undefined;
afterEach(() => c?.close());

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" });
const tmp = async (prefix: string) => realpath(await mkdtemp(path.join(tmpdir(), prefix)));

async function setup() {
  const dir = await tmp("cw-repo-");
  git(dir, "init");
  await writeFile(path.join(dir, "a.txt"), "1\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "init");
  const sent: ServerMsg[] = [];
  const opened: { untrusted?: true }[] = [];
  c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [],
      open: (o: { untrusted?: true }) => (opened.push(o), { send: async () => {}, interrupt: async () => {}, close: async () => {} }) as never,
    },
    startGateway: async () => { throw new Error("게이트웨이는 이 테스트에서 쓰지 않는다"); },
    worktreeRoot: await tmp("cw-root-"),
  });
  await c.handle({ type: "workspace.open", dir });
  const last = () => sent.filter((m): m is Extract<ServerMsg, { type: "worktrees" }> => m.type === "worktrees").at(-1)?.list;
  return { c, dir, last, sent, opened };
}

test("worktree 채팅이 열려 있으면 지우지 않고, 닫은 뒤에는 지우고 새 목록을 보낸다", async () => {
  const { c, dir, last, sent } = await setup();
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c2", worktree: "wt1" });
  await c.handle({ type: "worktree.list", workspaceId: dir });
  expect(last()?.map((w) => w.name)).toEqual(["wt1"]);
  await c.handle({ type: "worktree.remove", workspaceId: dir, name: "wt1" });
  expect(sent.filter((m) => m.type === "worktrees").at(-1)).toMatchObject({ error: expect.stringContaining("채팅이 열려") });
  await c.handle({ type: "chat.close", workspaceId: dir, chatId: "c2" });
  await c.handle({ type: "worktree.remove", workspaceId: dir, name: "wt1" });
  expect(last()).toEqual([]);
});

test("파일 탐색기·보기·저장·빠른 열기를 worktree 안에서 할 수 있고, 원래 폴더는 그대로다", async () => {
  const { c, dir, sent } = await setup();
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c2", worktree: "wt1" });
  const ready = sent.find((m): m is Extract<ServerMsg, { type: "chat.ready" }> => m.type === "chat.ready" && m.chatId === "c2")!;
  const wtDir = ready.worktree!.cwd;
  await writeFile(path.join(wtDir, "a.txt"), "wt\n");
  await writeFile(path.join(wtDir, "new.txt"), "n\n");

  await c.handle({ type: "tree.list", workspaceId: dir, dir: "", worktree: "wt1" });
  expect(sent.at(-1)).toMatchObject({ type: "tree", worktree: "wt1", names: ["a.txt", "new.txt"] });
  await c.handle({ type: "file.view", workspaceId: dir, path: "a.txt", worktree: "wt1" });
  expect(sent.at(-1)).toMatchObject({ type: "file.view", worktree: "wt1", view: { kind: "text", text: "wt\n" } });
  await c.handle({ type: "file.save", workspaceId: dir, path: "a.txt", text: "고침\n", base: "wt\n", worktree: "wt1" });
  expect(sent.at(-1)).toMatchObject({ type: "file.save", worktree: "wt1", view: { text: "고침\n" } });
  expect(await Bun.file(path.join(wtDir, "a.txt")).text()).toBe("고침\n");
  expect(await Bun.file(path.join(dir, "a.txt")).text()).toBe("1\n");
  await c.handle({ type: "files.all", workspaceId: dir, worktree: "wt1" });
  expect(sent.at(-1)).toMatchObject({ type: "files.all", worktree: "wt1", paths: ["a.txt", "new.txt"] });

  // worktree를 주지 않으면 원래 폴더, 없는 worktree면 오류로 답한다.
  await c.handle({ type: "file.view", workspaceId: dir, path: "a.txt" });
  expect(sent.at(-1)).toMatchObject({ type: "file.view", view: { text: "1\n" } });
  expect(sent.at(-1)).not.toHaveProperty("worktree");
  await c.handle({ type: "file.view", workspaceId: dir, path: "a.txt", worktree: "nope" });
  expect(sent.at(-1)).toMatchObject({ type: "file.view", worktree: "nope", error: expect.stringContaining("worktree를 찾을 수 없습니다") });
});

test("branch.list로 가지 목록을, chat.open branch로 그 가지 자체를 worktree 채팅으로 연다", async () => {
  const { c, dir, sent } = await setup();
  git(dir, "branch", "feature/x");
  await c.handle({ type: "branch.list", workspaceId: dir });
  const got = sent.filter((m): m is Extract<ServerMsg, { type: "branches" }> => m.type === "branches").at(-1)!;
  expect(got.list.map((b) => [b.name, b.checkedOut]).sort()).toEqual([["feature/x", false], [git(dir, "branch", "--show-current").trim(), true]]);
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c2", worktree: "feature-x", branch: "feature/x" });
  const ready = sent.find((m): m is Extract<ServerMsg, { type: "chat.ready" }> => m.type === "chat.ready" && m.chatId === "c2")!;
  expect(ready.worktree?.branch).toBe("feature/x");
});

test("고른 가지로 만든 worktree 채팅은 다시 열 때도 untrusted로 연다(프로젝트 훅을 읽지 않게), 새 가지 worktree는 아니다", async () => {
  const { c, dir, opened } = await setup();
  git(dir, "branch", "theirs");
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c2", worktree: "theirs", branch: "theirs" });
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c2", worktree: "theirs" });
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c3", worktree: "own1" });
  expect(opened.map((o) => o.untrusted)).toEqual([true, true, undefined]);
});
