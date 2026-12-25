import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ServerMsg } from "../shared/protocol";
import { Connection } from "./connection";
import { agentCommand } from "./terminal/terminals";

// 채팅 ↔ Claude 터미널 전환. 한 세션을 둘이 동시에 쓰지 않는지, 같은 조건(폴더·설정·격리)으로 여는지 본다.
const S = "85e633b4-7f4e-4c23-8a5b-f380332dcac2";
let c: Connection | undefined;
afterEach(() => c?.close());

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" });
const tmp = async () => realpath(await mkdtemp(path.join(tmpdir(), "conn-switch-")));

async function setup(o: { known?: boolean; chatDir?: true } = {}) {
  const dir = await tmp();
  git(dir, "init");
  await writeFile(path.join(dir, "a.txt"), "1");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "init");
  git(dir, "branch", "other");
  const sent: ServerMsg[] = [];
  const log: string[] = [];
  const spawned: { args: string[]; cwd: string }[] = [];
  const opened: { resume?: string }[] = [];
  c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [],
      open: (h: { resume?: string }) => {
        opened.push(h);
        log.push("chat open");
        return { async *send() {}, interrupt: async () => {}, close: async () => { await Bun.sleep(20); log.push("chat closed"); } } as never;
      },
    },
    startGateway: async () => { throw new Error("게이트웨이는 이 테스트에서 쓰지 않는다"); },
    history: { list: async () => [], read: async () => null, has: async () => o.known ?? true },
    worktreeRoot: await tmp(),
    ...(o.chatDir ? { chatDir: dir } : {}),
    spawnPty: (_file, args, { cwd }) => {
      log.push("term open");
      spawned.push({ args, cwd });
      let exit = (_: { exitCode?: number }) => {};
      return { onData: () => {}, onExit: (cb) => (exit = cb), write: () => {}, resize: () => {}, kill: () => setTimeout(() => { log.push("term exited"); exit({}); }, 30) };
    },
  });
  await c.handle({ type: "workspace.open", dir });
  const term = (chat: { chatId: string; worktree?: string }, settings = {}) =>
    c!.handle({ type: "term.open", termId: "t1", workspaceId: dir, cols: 80, rows: 24, agent: { session: S, settings, chat } });
  return { c, dir, sent, log, spawned, opened, term };
}

test("터미널로: 채팅을 닫은 뒤 같은 세션·설정으로 띄운다. 채팅으로: 터미널이 끝난 뒤 이어 연다", async () => {
  const { c, dir, log, spawned, opened, term } = await setup();
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "main", resume: S });
  await term({ chatId: "main" }, { model: "opus", effort: "high", permissionMode: "bypassPermissions" });
  expect(spawned).toEqual([{ args: ["--resume", S, "--model", "opus", "--effort", "high", "--permission-mode", "bypassPermissions"], cwd: dir }]);
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "main", resume: S, fromTerm: "t1" });
  expect(log).toEqual(["chat open", "chat closed", "term open", "term exited", "chat open"]);
  expect(opened[1]!.resume).toBe(S);
});

test("터미널이 아직 뜨는 중에 되돌려도 터미널이 남지 않는다", async () => {
  const { c, dir, log, term } = await setup();
  const opening = term({ chatId: "main" });
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "main", resume: S, fromTerm: "t1" });
  await opening;
  expect(log).toEqual(["term open", "term exited", "chat open"]);
});

test("터미널에서 대화가 없었으면 새 세션으로 열고 fresh로 알린다", async () => {
  const { c, dir, sent, spawned, opened, term } = await setup({ known: false });
  await term({ chatId: "main" });
  expect(spawned[0]!.args).toEqual(["--session-id", S]);
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "main", resume: S, fromTerm: "t1" });
  expect(opened[0]!.resume).toBeUndefined();
  expect(sent.find((m) => m.type === "chat.ready")).toMatchObject({ fresh: true });
});

test("worktree 채팅은 그 안에서 띄우고, 고른 가지면 프로젝트 설정을 읽지 않으며, 떠 있는 동안 worktree를 지우지 않는다", async () => {
  const { c, dir, sent, spawned, term } = await setup();
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c1", worktree: "wt1", branch: "other" });
  await term({ chatId: "c1", worktree: "wt1" });
  expect(path.basename(spawned[0]!.cwd)).toBe("wt1");
  expect(spawned[0]!.args).toEqual(["--resume", S, "--setting-sources", "user", "--strict-mcp-config"]);
  await c.handle({ type: "worktree.remove", workspaceId: dir, name: "wt1" });
  expect(sent.at(-1)).toMatchObject({ type: "worktrees", error: expect.stringContaining("터미널이 열려") });
});

test("MCP가 있는 팩을 붙인 폴더: 채팅에서 옮겨 오거나 전체 허용이면 외부 MCP를 끈다", async () => {
  const { c, dir, sent, spawned, term } = await setup();
  const pack = path.join(dir, ".gaon/packs/p1");
  await mkdir(pack, { recursive: true });
  await writeFile(path.join(pack, "pack.json"), JSON.stringify({ id: "p1", name: "P", description: "d", onboarding: [], tabs: [], summary: [], mcp: { x: { command: "true", args: [], env: [], tools: { pay: "commit" } } } }));
  await c.handle({ type: "workspace.close", workspaceId: dir });
  await c.handle({ type: "workspace.open", dir });
  const strict = () => spawned.map((s) => s.args.includes("--strict-mcp-config"));
  // 아직 승인하지 않은 팩도 막는다.
  const confirm = sent.find((m): m is Extract<ServerMsg, { type: "pack.confirm" }> => m.type === "pack.confirm")!;
  await c.handle({ type: "term.open", termId: "t0", workspaceId: dir, cols: 80, rows: 24, agent: { session: S, chat: { chatId: "main" } } });
  expect(strict()).toEqual([true]);
  await c.handle({ type: "pack.trust", workspaceId: dir, packId: "p1", fingerprint: confirm.fingerprint });
  spawned.length = 0;
  await term({ chatId: "main" });
  const plain = (termId: string, settings = {}) => c.handle({ type: "term.open", termId, workspaceId: dir, cols: 80, rows: 24, agent: { session: S, settings } });
  await plain("t2");
  await plain("t3", { permissionMode: "bypassPermissions" });
  expect(strict()).toEqual([true, false, true]);
});

test("일반 채팅은 터미널로 볼 수 없다", async () => {
  const { sent, spawned, term } = await setup({ chatDir: true });
  await term({ chatId: "main" });
  expect(spawned).toEqual([]);
  expect(sent.at(-1)).toEqual({ type: "error", message: "일반 채팅은 터미널로 볼 수 없습니다" });
});

test("agentCommand: 설정 값이 다른 옵션으로 읽히지 않게 거부한다", () => {
  expect(agentCommand(S, true, { settings: { model: "default" } }).args).toEqual(["--resume", S]);
  expect(agentCommand(S, true, { settings: { model: "claude-opus-5-6[1m]" } }).args).toEqual(["--resume", S, "--model", "claude-opus-5-6[1m]"]);
  expect(() => agentCommand(S, true, { settings: { model: "--mcp-config" } })).toThrow("모델 이름");
  expect(() => agentCommand(S, true, { settings: { effort: "--x" } })).toThrow("추론 강도");
  expect(() => agentCommand(S, true, { settings: { permissionMode: "--x" as never } })).toThrow("권한 모드");
});
