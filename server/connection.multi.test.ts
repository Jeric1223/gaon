import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, ChatSettings, ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import type { OpenSessionOptions } from "./harness/manager";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "conn-multi-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

function setup(defaultDir?: string, extra: Partial<ConnectionDeps> = {}) {
  const sent: ServerMsg[] = [];
  const opened: OpenSessionOptions[] = [];
  const closed: number[] = [];
  const configured: ChatSettings[] = [];
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [],
      open: (o) => {
        const n = opened.push(o);
        return {
          async *send(text: string): AsyncGenerator<ChatEvent> {
            yield { type: "text", text: `s${n}:${text.slice(-1)}` };
            yield { type: "done" };
          },
          interrupt: async () => {},
          close: async () => void closed.push(n),
          options: async () => ({ models: [{ id: "m1", label: "M1", efforts: ["high"] }], permissionModes: ["default", "plan"] }),
          configure: (s) => void configured.push(s),
        };
      },
    },
    startGateway: async () => {
      throw new Error("게이트웨이는 이 테스트에서 쓰지 않는다");
    },
    defaultWorkspaceDir: defaultDir,
    ...extra,
  };
  return { c: new Connection((m) => sent.push(m), deps), sent, opened, closed, configured };
}

const mk = async (name: string) => {
  const dir = path.join(tmp, name);
  await mkdir(dir);
  return dir;
};
const of = <T extends ServerMsg["type"]>(sent: ServerMsg[], type: T) =>
  sent.filter((m): m is Extract<ServerMsg, { type: T }> => m.type === type);

test("워크스페이스를 둘 열어도 서로의 채팅 세션을 닫지 않는다", async () => {
  const { c, opened, closed } = setup();
  const a = await mk("a");
  const b = await mk("b");
  await c.handle({ type: "workspace.open", dir: a });
  await c.handle({ type: "chat.open", harness: "claude" });
  await c.handle({ type: "workspace.open", dir: b });
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(opened.map((o) => path.basename(o.cwd))).toEqual(["a", "b"]);
  expect(closed).toEqual([]);
});

test("workspace.ready와 chat.ready는 자신의 id를 싣는다", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "workspace.open", dir: await mk("a") });
  const { workspaceId } = of(sent, "workspace.ready")[0]!;
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c1" });
  expect(of(sent, "chat.ready")[0]).toMatchObject({ workspaceId, chatId: "c1" });
});

test("같은 워크스페이스의 채팅은 chatId별로 세션을 따로 갖고, 이벤트에 chatId가 붙는다", async () => {
  const { c, sent, opened } = setup();
  await c.handle({ type: "workspace.open", dir: await mk("a") });
  const { workspaceId } = of(sent, "workspace.ready")[0]!;
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c1" });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c2" });
  expect(opened).toHaveLength(2);
  await c.handle({ type: "chat.send", text: "x", chatId: "c2" });
  const texts = of(sent, "chat.event").filter((m) => m.event.type === "text");
  expect(texts).toEqual([{ type: "chat.event", workspaceId, chatId: "c2", event: { type: "text", text: "s2:x" } }]);
});

test("한 채팅이 응답 중이어도 다른 채팅은 보낼 수 있다", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "workspace.open", dir: await mk("a") });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c1" });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c2" });
  await Promise.all([c.handle({ type: "chat.send", text: "1", chatId: "c1" }), c.handle({ type: "chat.send", text: "2", chatId: "c2" })]);
  expect(of(sent, "error")).toEqual([]);
  expect(of(sent, "chat.event").filter((m) => m.event.type === "done")).toHaveLength(2);
});

test("chat.close는 그 채팅의 세션만 닫고, 닫은 채팅에 보내면 error", async () => {
  const { c, sent, closed } = setup();
  await c.handle({ type: "workspace.open", dir: await mk("a") });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c1" });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c2" });
  await c.handle({ type: "chat.close", chatId: "c1" });
  expect(closed).toEqual([1]);
  await c.handle({ type: "chat.send", text: "x", chatId: "c1" });
  expect(of(sent, "error")).toHaveLength(1);
});

test("workspace.close는 그 워크스페이스의 채팅만 모두 닫는다", async () => {
  const { c, sent, closed } = setup();
  const a = await mk("a");
  await c.handle({ type: "workspace.open", dir: a });
  const idA = of(sent, "workspace.ready")[0]!.workspaceId;
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c1" });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c2" });
  await c.handle({ type: "workspace.open", dir: await mk("b") });
  await c.handle({ type: "chat.open", harness: "claude" });
  await c.handle({ type: "workspace.close", workspaceId: idA });
  expect(closed.sort()).toEqual([1, 2]);
  expect(of(sent, "workspace.closed")).toEqual([{ type: "workspace.closed", workspaceId: idA }]);
});

test("권한 요청은 어느 채팅의 것인지 싣고, 그 채팅을 닫으면 거부로 해소된다", async () => {
  const { c, sent, opened } = setup();
  await c.handle({ type: "workspace.open", dir: await mk("a") });
  const { workspaceId } = of(sent, "workspace.ready")[0]!;
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c1" });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c2" });
  const p1 = opened[0]!.askPermission({ tool: "Bash" });
  const p2 = opened[1]!.askPermission({ tool: "Bash" });
  expect(of(sent, "permission.request").map((m) => [m.workspaceId, m.chatId])).toEqual([[workspaceId, "c1"], [workspaceId, "c2"]]);
  await c.handle({ type: "chat.close", chatId: "c1" });
  expect(await p1).toEqual({ allow: false });
  const id2 = of(sent, "permission.request")[1]!.id;
  await c.handle({ type: "permission.answer", id: id2, allow: true });
  expect(await p2).toEqual({ allow: true });
});

test("chat.ready 뒤에 그 채팅의 모델·권한 모드 선택지를 보낸다", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "workspace.open", dir: await mk("a") });
  const { workspaceId } = of(sent, "workspace.ready")[0]!;
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c1" });
  const types = sent.map((m) => m.type);
  expect(types.indexOf("chat.options")).toBeGreaterThan(types.indexOf("chat.ready"));
  expect(of(sent, "chat.options")[0]).toEqual({
    type: "chat.options", workspaceId, chatId: "c1",
    models: [{ id: "m1", label: "M1", efforts: ["high"] }], permissionModes: ["default", "plan"],
  });
});

test("chat.configure는 그 채팅의 세션에만 설정을 넘긴다", async () => {
  const { c, configured } = setup();
  await c.handle({ type: "workspace.open", dir: await mk("a") });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c1" });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c2" });
  await c.handle({ type: "chat.configure", chatId: "c2", settings: { model: "m1", effort: "high", permissionMode: "plan" } });
  expect(configured).toEqual([{ model: "m1", effort: "high", permissionMode: "plan" }]);
});

test("chat.configure의 알 수 없는 권한 모드는 세션에 넘기지 않고 error", async () => {
  const { c, sent, configured } = setup();
  await c.handle({ type: "workspace.open", dir: await mk("a") });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c1" });
  await c.handle({ type: "chat.configure", chatId: "c1", settings: { permissionMode: "yolo" as never } });
  expect(configured).toEqual([]);
  expect(of(sent, "error")).toHaveLength(1);
});

test("dir 없이 workspace.open하면 기본 폴더를 만들어 연다", async () => {
  const { c, sent } = setup(path.join(tmp, "home", "gaon"));
  await c.handle({ type: "workspace.open" });
  const ready = of(sent, "workspace.ready")[0]!;
  expect(path.basename(ready.dir)).toBe("gaon");
  expect((await stat(ready.dir)).isDirectory()).toBe(true);
});

test("worktree를 달라고 연 채팅은 저장소의 새 worktree에서 돌고, chat.ready에 가지 이름을 싣는다", async () => {
  const root = await mk("wt");
  const { c, sent, opened } = setup(undefined, { worktreeRoot: root });
  const repo = await mk("repo");
  const run = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: repo });
  run("init");
  run("commit", "--allow-empty", "-m", "init");
  await c.handle({ type: "workspace.open", dir: repo });
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c2", worktree: "abc1" });
  expect(opened.at(-1)!.cwd).toBe(path.join(root, "repo", "abc1"));
  expect(of(sent, "chat.ready").at(-1)).toMatchObject({ chatId: "c2", worktree: { branch: "gaon/abc1" } });
});

test("worktree 폴더가 정해지지 않았으면 worktree 채팅을 열지 않는다", async () => {
  const { c, sent, opened } = setup();
  await c.handle({ type: "workspace.open", dir: await mk("a") });
  await c.handle({ type: "chat.open", harness: "claude", worktree: "abc1" });
  expect(of(sent, "error").at(-1)?.message).toContain("worktree");
  expect(opened).toEqual([]);
});
