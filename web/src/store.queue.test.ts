// 서버가 실제 openSession에서 내는 이벤트를 웹 스토어에 그대로 넣어 대기열이 나가는지 본다.
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { openSession } from "../../server/harness/manager";
import type { ClientMsg, ServerMsg } from "../../shared/protocol";
import { selectChat, useStore } from "./store";

const real = { ...(await import("@justin06lee/yagami")) };
const globals = globalThis as unknown as { WebSocket: unknown; location: unknown };
const before = { WebSocket: globals.WebSocket, location: globals.location };

/** 로그인·한도 같은 API 오류로 끝나는 턴 하나. */
class LimitSession {
  send() {}
  async *[Symbol.asyncIterator]() {
    yield { type: "assistant", message: { content: [{ type: "text", text: "limit reached" }] }, error: "rate_limit" };
    yield { type: "result", subtype: "success", is_error: true, result: "limit reached", api_error_status: 429 };
  }
  close() {}
}

const sent: ClientMsg[] = [];
let receive = (_m: ServerMsg) => {};
class FakeSocket {
  static OPEN = 1;
  readyState = 1;
  set onmessage(f: (e: { data: string }) => void) {
    receive = (m) => f({ data: JSON.stringify(m) });
  }
  send(data: string) {
    sent.push(JSON.parse(data) as ClientMsg);
  }
  close() {}
}

beforeAll(() => {
  mock.module("@justin06lee/yagami", () => ({ ...real, AgentSession: LimitSession }));
  globals.WebSocket = FakeSocket;
  globals.location = { hash: "", hostname: "" };
});
afterAll(() => {
  mock.module("@justin06lee/yagami", () => real);
  Object.assign(globals, before);
});

test("실패한 턴 뒤에는 대기열의 다음 메시지를 보내지 않는다", async () => {
  const s = useStore.getState();
  s.connect();
  receive({ type: "workspace.ready", dir: "/w", workspaceId: "/w" });
  receive({ type: "chat.ready", workspaceId: "/w", chatId: "main" });
  s.sendChat("첫 번째");
  s.queueChat("두 번째");

  const session = openSession({ harness: "claude", cwd: "/tmp", mcp: undefined, askPermission: async () => ({ allow: false }) });
  for await (const event of session.send("첫 번째")) receive({ type: "chat.event", workspaceId: "/w", chatId: "main", event });

  expect(sent.flatMap((m) => (m.type === "chat.send" ? [m.text] : []))).toEqual(["첫 번째"]);
  expect(selectChat(useStore.getState()).queue).toEqual([{ text: "두 번째" }]);
  expect(selectChat(useStore.getState())).toMatchObject({ streaming: false, notice: { kind: "limit" } });
});
