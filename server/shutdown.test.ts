// 앱 종료 때 close()를 기다리면 채팅(과 그 MCP)·터미널이 실제로 끝나 있어야 한다.
import { expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Connection } from "./connection";
import { Terminals } from "./terminal/terminals";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("close를 두 번 불러도, 나중에 부른 쪽도 정리가 끝날 때까지 기다린다. 채팅들은 함께 닫는다", async () => {
  const log: string[] = [];
  let n = 0;
  const c = new Connection(() => {}, {
    chatDir: path.join(tmpdir(), "no-chat"),
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    startGateway: async () => {
      throw new Error("unused");
    },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: () => {
        const id = ++n;
        return {
          async *send() {},
          interrupt: async () => {},
          close: async () => {
            log.push(`start ${id}`);
            await sleep(30);
            log.push(`end ${id}`);
          },
        };
      },
    },
  });
  const dir = await mkdtemp(path.join(tmpdir(), "shut-"));
  await c.handle({ type: "workspace.open", dir });
  for (const chatId of ["a", "b"]) await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId });

  void c.close(); // ws가 끊기며 부르는 쪽
  await c.close(); // 앱 종료가 기다리는 쪽
  expect(log).toEqual(["start 1", "start 2", "end 1", "end 2"]);
});

test("closeAll은 터미널 프로세스가 끝난 뒤에 풀린다", async () => {
  let exited = false;
  const t = new Terminals({ onData: () => {}, onExit: () => {} }, "/bin/zsh", () => {
    let done = (_e: { exitCode?: number }) => {};
    return {
      onData: () => {},
      onExit: (cb) => void (done = cb),
      write: () => {},
      resize: () => {},
      kill: () => void setTimeout(() => ((exited = true), done({})), 30),
    };
  });
  t.open("a", "/w", "/w", 80, 24, { file: "x", args: [] });
  await t.closeAll();
  expect(exited).toBe(true);
});
