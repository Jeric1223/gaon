// git.discard의 서버 조건: 값 검사, 폰 거부, 그 폴더에서 누가 파일을 고치는 동안 거부.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ChatEvent, ClientMsg, ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import { featureRepo } from "./git/prFixture";
import { Hub } from "./phone/hub";
import { activeRewinds, activeTurns } from "./rewind";

let repo: Awaited<ReturnType<typeof featureRepo>>;
const opened: Connection[] = [];
beforeEach(async () => {
  repo = await featureRepo();
  await writeFile(file(), "고침\n");
});
afterEach(async () => {
  for (const c of opened.splice(0)) await c.close();
  activeTurns.clear();
  activeRewinds.clear();
  await rm(repo.tmp, { recursive: true, force: true });
});
const file = () => path.join(repo.work, "login");
const HEAD = "login 내용\n";

async function open(deps: Partial<ConnectionDeps> = {}) {
  const sent: ServerMsg[] = [];
  const c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    startGateway: async () => {
      throw new Error("unused");
    },
    harness: {
      list: () => [],
      open: () => ({
        async *send(): AsyncGenerator<ChatEvent> {
          yield { type: "done" };
        },
        interrupt: async () => {},
        close: async () => {},
      }),
    },
    ...deps,
  });
  opened.push(c);
  await c.handle({ type: "workspace.open", dir: repo.work });
  const ask = async (msg: Record<string, unknown>, origin?: "phone") => {
    const from = sent.length;
    await c.handle({ workspaceId: repo.work, ...msg } as ClientMsg, origin);
    return sent.slice(from);
  };
  const request = async () => {
    const [d] = await ask({ type: "git.diff", path: "login" });
    const discard = (d as Extract<ServerMsg, { type: "git.diff" }>).discard!;
    if (!("rev" in discard)) throw new Error(discard.reason);
    return { type: "git.discard", path: "login", hunk: 0, rev: discard.rev };
  };
  return { c, ask, request };
}

test("diff가 준 rev로 버리고, 결과와 새 상태를 보낸다", async () => {
  const { ask, request } = await open();
  const got = await ask(await request());
  expect(got[0]).toEqual({ type: "git.discard", workspaceId: repo.work, path: "login" });
  expect(got[1]).toMatchObject({ type: "git", status: { files: [] } });
  expect(await readFile(file(), "utf8")).toBe(HEAD);
});

test("그사이 바뀌면 이유를 답하고 바꾸지 않는다", async () => {
  const { ask, request } = await open();
  const msg = await request();
  await writeFile(file(), "또 고침\n");
  expect((await ask(msg))[0]).toMatchObject({ type: "git.discard", error: expect.stringContaining("바뀌어") });
  expect(await readFile(file(), "utf8")).toBe("또 고침\n");
});

test("형식이 아닌 값은 거부한다", async () => {
  const { ask, request } = await open();
  const msg = await request();
  for (const patch of [{ path: 1 }, { rev: null }, { hunk: "0" }, { hunk: -1 }, { hunk: 0.5 }]) expect((await ask({ ...msg, ...patch }))[0]).toMatchObject({ type: "error" });
  expect(await readFile(file(), "utf8")).toBe("고침\n");
});

test("같은 폴더에서 응답 중이거나 파일을 바꾸는 중이면 거부하고, 끝나면 잠금을 남기지 않는다", async () => {
  const { ask, request } = await open();
  const msg = await request();
  for (const [set, text] of [[activeTurns, "응답 중"], [activeRewinds, "바꾸는 중"]] as const) {
    const lock = { cwd: repo.work };
    set.add(lock);
    expect((await ask(msg))[0]).toMatchObject({ type: "git.discard", error: expect.stringContaining(text) });
    expect(await readFile(file(), "utf8")).toBe("고침\n");
    set.delete(lock);
  }
  await ask(msg);
  expect(activeRewinds.size).toBe(0);
  expect(await readFile(file(), "utf8")).toBe(HEAD);
});

test("폰에서는 버릴 수 없다(허용 목록에도 없고 서버도 거부한다)", async () => {
  const { ask, request } = await open();
  const msg = await request();
  expect(await ask(msg, "phone")).toEqual([{ type: "error", message: "폰에서는 변경을 버릴 수 없습니다" }]);
  const hub = new Hub();
  const { id } = hub.register({ snapshot: () => [], handle: async () => {} });
  for (const terminal of [false, true]) await expect(hub.route(id, { workspaceId: repo.work, ...msg } as ClientMsg, { terminal })).rejects.toThrow("폰에서 쓸 수 없는 명령");
  expect(await readFile(file(), "utf8")).toBe("고침\n");
});

test("버리는 동안 그 저장소를 잠가 전송을 막는다", async () => {
  const { ask, request } = await open();
  const msg = await request();
  const add = spyOn(activeRewinds, "add");
  await ask(msg);
  expect(add.mock.calls).toEqual([[{ cwd: repo.work }]]);
  add.mockRestore();
});

test("이 폴더에서 목표가 진행 중이면 거부한다", async () => {
  const { c, ask, request } = await open({ judge: () => new Promise(() => {}) });
  const msg = await request();
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: repo.work, chatId: "main" });
  await c.handle({ type: "goal.start", workspaceId: repo.work, chatId: "main", text: "목표" });
  expect((await ask(msg))[0]).toMatchObject({ type: "git.discard", error: expect.stringContaining("목표가 진행 중") });
  expect(await readFile(file(), "utf8")).toBe("고침\n");
});
