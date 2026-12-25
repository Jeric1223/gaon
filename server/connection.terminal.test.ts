import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ServerMsg } from "../shared/protocol";
import { Connection } from "./connection";
import { pipePty } from "./terminal/pipePty";

let tmp: string;
let c: Connection | undefined;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "conn-term-")));
});
afterEach(async () => {
  await c?.close();
  await rm(tmp, { recursive: true, force: true });
});

function setup() {
  const sent: ServerMsg[] = [];
  c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => { throw new Error("채팅은 이 테스트에서 쓰지 않는다"); } },
    startGateway: async () => { throw new Error("게이트웨이는 이 테스트에서 쓰지 않는다"); },
    shell: "/bin/sh",
    spawnPty: pipePty,
  });
  const output = (termId: string) =>
    sent.filter((m): m is Extract<ServerMsg, { type: "term.data" }> => m.type === "term.data" && m.termId === termId).map((m) => m.data).join("");
  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await Bun.sleep(50);
    expect(check()).toBe(true);
  };
  return { c, sent, output, waitFor };
}

test("워크스페이스 폴더에서 터미널이 열리고 입력·출력이 오간다", async () => {
  const { c, output, waitFor } = setup();
  await c.handle({ type: "workspace.open", dir: tmp });
  await c.handle({ type: "term.open", termId: "t1", workspaceId: tmp, cols: 80, rows: 24 });
  await c.handle({ type: "term.input", termId: "t1", data: "pwd\n" });
  await waitFor(() => output("t1").includes(tmp));
});

test("열리지 않은 워크스페이스의 터미널은 거부한다", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "term.open", termId: "t1", workspaceId: "/nope", cols: 80, rows: 24 });
  expect(sent.at(-1)).toEqual({ type: "error", message: "워크스페이스를 먼저 여세요" });
});

test("다시 열면 지난 출력을 replay로 보낸다", async () => {
  const { c, sent, output, waitFor } = setup();
  await c.handle({ type: "workspace.open", dir: tmp });
  await c.handle({ type: "term.open", termId: "t1", workspaceId: tmp, cols: 80, rows: 24 });
  await c.handle({ type: "term.input", termId: "t1", data: "echo AGAIN\n" });
  await waitFor(() => output("t1").includes("AGAIN"));
  await c.handle({ type: "term.open", termId: "t1", workspaceId: tmp, cols: 80, rows: 24 });
  const last = sent.at(-1);
  expect(last?.type === "term.data" && last.replay && last.data.includes("AGAIN")).toBe(true);
});

test("셸이 끝나면 term.exit, 워크스페이스를 닫으면 셸도 끝난다", async () => {
  const { c, sent, output, waitFor } = setup();
  await c.handle({ type: "workspace.open", dir: tmp });
  await c.handle({ type: "term.open", termId: "quit", workspaceId: tmp, cols: 80, rows: 24 });
  await c.handle({ type: "term.input", termId: "quit", data: "exit\n" });
  await waitFor(() => sent.some((m) => m.type === "term.exit" && m.termId === "quit"));

  await c.handle({ type: "term.open", termId: "t2", workspaceId: tmp, cols: 80, rows: 24 });
  await c.handle({ type: "workspace.close", workspaceId: tmp });
  await c.handle({ type: "term.input", termId: "t2", data: "echo GONE\n" });
  await Bun.sleep(300);
  expect(output("t2")).not.toContain("GONE");
});

test("Claude Code 터미널: 형식이 아닌 세션 id는 셸을 띄우지 않고 거부한다", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "workspace.open", dir: tmp });
  await c.handle({ type: "term.open", termId: "a1", workspaceId: tmp, cols: 80, rows: 24, agent: { session: "x; rm -rf ~" } });
  expect(sent.at(-1)).toEqual({ type: "error", message: "세션 id 형식이 아닙니다" });
});

test("Claude Code 터미널: 세션 기록이 있으면 --resume, 없으면 --session-id로 그 id를 쓴다", async () => {
  const spawned: string[][] = [];
  const known = "85e633b4-7f4e-4c23-8a5b-f380332dcac2";
  const fresh = "0b8a3f2e-1c4d-4e5f-9a6b-7c8d9e0f1a2b";
  c = new Connection(() => {}, {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => { throw new Error("채팅은 이 테스트에서 쓰지 않는다"); } },
    startGateway: async () => { throw new Error("게이트웨이는 이 테스트에서 쓰지 않는다"); },
    history: { list: async () => [], read: async () => null, has: async (_cwd, id) => id === known },
    spawnPty: (file, args) => {
      spawned.push([file, ...args]);
      return { onData: () => {}, onExit: () => {}, write: () => {}, resize: () => {}, kill: () => {} };
    },
  });
  await c.handle({ type: "workspace.open", dir: tmp });
  await c.handle({ type: "term.open", termId: "a1", workspaceId: tmp, cols: 80, rows: 24, agent: { session: known } });
  await c.handle({ type: "term.open", termId: "a2", workspaceId: tmp, cols: 80, rows: 24, agent: { session: fresh } });
  expect(spawned).toEqual([
    ["claude", "--resume", known],
    ["claude", "--session-id", fresh],
  ]);
});

test("원격 터미널: ssh.hosts로 Host 목록을 주고, term.open의 ssh가 목록에 있을 때만 ssh로 띄운다", async () => {
  const spawned: string[][] = [];
  const sent: ServerMsg[] = [];
  c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => { throw new Error("채팅은 이 테스트에서 쓰지 않는다"); } },
    startGateway: async () => { throw new Error("게이트웨이는 이 테스트에서 쓰지 않는다"); },
    sshConfig: async () => "Host dev-box\nHost *\n",
    spawnPty: (file, args) => {
      spawned.push([file, ...args]);
      return { onData: () => {}, onExit: () => {}, write: () => {}, resize: () => {}, kill: () => {} };
    },
  });
  await c.handle({ type: "workspace.open", dir: tmp });
  await c.handle({ type: "ssh.hosts" });
  expect(sent.at(-1)).toEqual({ type: "ssh.hosts", hosts: ["dev-box"] });
  await c.handle({ type: "term.open", termId: "s1", workspaceId: tmp, cols: 80, rows: 24, ssh: "dev-box" });
  await c.handle({ type: "term.open", termId: "s2", workspaceId: tmp, cols: 80, rows: 24, ssh: "evil; rm -rf ~" });
  expect(spawned).toEqual([["ssh", "--", "dev-box"]]);
  expect(sent.at(-1)).toEqual({ type: "error", message: "~/.ssh/config에 없는 Host입니다: evil; rm -rf ~" });
});
