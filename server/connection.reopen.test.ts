// 닫자마자 같은 id로 다시 연 채팅(⇧⌘T). 서버는 메시지를 기다리지 않고 잇달아 처리한다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import { GoalStore } from "./goal/store";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "conn-reopen-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

test("닫기가 끝나기 전에 다시 연 채팅은 닫기에 휩쓸리지 않는다", async () => {
  const sent: ServerMsg[] = [];
  const closed: number[] = [];
  let opened = 0;
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [],
      open: () => {
        const n = ++opened;
        return {
          async *send(): AsyncGenerator<ChatEvent> {
            yield { type: "done" };
          },
          interrupt: async () => {},
          close: async () => void closed.push(n),
        };
      },
    },
    startGateway: async () => {
      throw new Error("게이트웨이는 이 테스트에서 쓰지 않는다");
    },
    goals: new GoalStore(path.join(tmp, "goals.json")),
    judge: async () => {
      throw new Error("목표 판단은 이 테스트에서 쓰지 않는다");
    },
  };
  const c = new Connection((m) => sent.push(m), deps);
  await c.handle({ type: "workspace.open", dir: tmp });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c1" });

  const closing = c.handle({ type: "chat.close", chatId: "c1" });
  const reopening = c.handle({ type: "chat.open", harness: "claude", chatId: "c1" });
  await Promise.all([closing, reopening]);
  await c.handle({ type: "chat.send", text: "이어서", chatId: "c1" });

  expect(sent.filter((m) => m.type === "error")).toEqual([]);
  expect(closed).toEqual([1]);
});
