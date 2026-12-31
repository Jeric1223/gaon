import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, ChatImage, ChatSettings, ClientMsg, Goal, ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import { GoalStore } from "./goal/store";
import { Hub } from "./phone/hub";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "conn-phone-chat-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]).toString("base64");

async function setup(over: Partial<ConnectionDeps> = {}) {
  const mac: ServerMsg[] = [];
  const phone: ServerMsg[] = [];
  const configured: ChatSettings[] = [];
  const sentImages: Array<ChatImage[] | undefined> = [];
  const opened: string[] = [];
  let hold: Promise<void> | undefined;
  const hub = new Hub();
  hub.subscribe((e) => phone.push(e.msg));
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => ["claude", "codex", "gemini"].map((id) => ({ id, label: id.toUpperCase(), installed: id !== "codex", loginCommand: "", installHint: "" })),
      open: (o) => {
        opened.push(o.harness);
        return {
          async *send(_text: string, images?: ChatImage[]): AsyncGenerator<ChatEvent> {
            sentImages.push(images);
            await hold;
            yield { type: "tool", id: "t1", name: "Bash", status: "started", input: { command: "ls" } };
            yield { type: "tool", id: "t1", name: "", status: "completed", output: "결과글" };
            yield { type: "done" };
          },
          interrupt: async () => {},
          close: async () => {},
          options: async () => ({ models: o.harness === "claude" ? [{ id: "opus", label: "Opus", efforts: ["low", "high"] }, { id: "haiku", label: "Haiku", efforts: [] }] : [], permissionModes: ["default", "bypassPermissions"] }),
          configure: (s) => void configured.push(s),
        };
      },
    },
    startGateway: async () => {
      throw new Error("미사용");
    },
    hub,
    ...over,
  };
  const c = new Connection((m) => mac.push(m), deps);
  const dir = path.join(tmp, "proj");
  await mkdir(dir);
  await c.handle({ type: "workspace.open", dir });
  await c.handle({ type: "chat.open", harness: "claude" });
  const connId = hub.snapshot()[0]!.connId;
  const route = (m: Record<string, unknown>) => hub.route(connId, { workspaceId: dir, chatId: "main", ...m } as unknown as ClientMsg);
  const chat = (id = "main") => hub.snapshot()[0]!.workspaces[0]!.chats.find((x) => x.chatId === id);
  return { c, dir, hub, mac, phone, configured, sentImages, opened, route, chat, block: (p?: Promise<void>) => (hold = p) };
}

test("도구 결과는 폰이 물을 때만 폰에만 간다", async () => {
  const t = await setup();
  await t.c.handle({ type: "chat.send", text: "해 줘" });
  expect(JSON.stringify([t.mac, t.phone, t.hub.snapshot()])).not.toContain("결과글");
  await t.route({ type: "chat.tool", id: "t1" });
  expect(t.phone.at(-1)).toEqual({ type: "chat.tool", workspaceId: t.dir, chatId: "main", id: "t1", name: "Bash", input: { command: "ls" }, output: "결과글" });
  await t.route({ type: "chat.tool", id: "없음" });
  expect(t.phone.at(-1)).toEqual({ type: "chat.tool", workspaceId: t.dir, chatId: "main", id: "없음" });
  expect(t.mac.some((m) => m.type === "chat.tool")).toBe(false);
});

test("폰의 사진은 에이전트와 맥 화면에 가고, 폰에는 장수만 간다. Codex 채팅에는 거부한다", async () => {
  const t = await setup();
  const images = [{ data: PNG, mediaType: "image/png" }];
  await t.route({ type: "chat.send", text: "봐 줘", images });
  expect(t.sentImages).toEqual([images]);
  expect(t.mac.find((m) => m.type === "chat.user")).toMatchObject({ from: "phone", images });
  expect(t.phone.find((m) => m.type === "chat.user")).toEqual({ type: "chat.user", workspaceId: t.dir, chatId: "main", text: "봐 줘", from: "phone", imageCount: 1 });
  expect(t.chat()!.items[0]).toEqual({ type: "user", text: "봐 줘", imageCount: 1 });
  await t.route({ type: "chat.open", harness: "codex", chatId: "x" });
  await expect(t.route({ type: "chat.send", text: "봐 줘", images, chatId: "x" })).rejects.toThrow("Claude 채팅에만");
  expect(t.sentImages).toHaveLength(1);
});

test("폰의 보내기가 실패하면 맥이 아니라 그 폰에 알린다", async () => {
  const t = await setup();
  let go = () => {};
  t.block(new Promise((r) => (go = r)));
  const first = t.route({ type: "chat.send", text: "하나" });
  await Bun.sleep(5);
  await expect(t.route({ type: "chat.send", text: "둘" })).rejects.toThrow("이전 응답이 끝나지 않았습니다");
  await expect(t.route({ type: "chat.send", text: "둘", chatId: "없음" })).rejects.toThrow("열려 있지 않습니다");
  go();
  await first;
  expect(t.mac.some((m) => m.type === "error")).toBe(false);
});

test("새 채팅에서 고른 에이전트와 모델로 열고, 맥 화면에도 알린다", async () => {
  const t = await setup();
  expect(t.hub.snapshot()[0]!.agents).toEqual([
    { id: "claude", label: "CLAUDE", installed: true, models: [{ id: "opus", label: "Opus", efforts: ["low", "high"] }, { id: "haiku", label: "Haiku", efforts: [] }], permissionModes: ["default", "bypassPermissions"] },
    { id: "codex", label: "CODEX", installed: false, models: [] },
  ]);
  await t.route({ type: "chat.open", harness: "claude", chatId: "n", settings: { model: "opus", effort: "high" } });
  expect(t.configured).toEqual([{ model: "opus", effort: "high" }]);
  expect(t.chat("n")).toMatchObject({ harness: "claude", model: "opus", effort: "high" });
  expect(t.mac).toContainEqual({ type: "chat.settings", workspaceId: t.dir, chatId: "n", harness: "claude", settings: { model: "opus", effort: "high" } });
  await t.route({ type: "chat.open", harness: "codex", chatId: "cx" });
  expect(t.mac).toContainEqual({ type: "chat.settings", workspaceId: t.dir, chatId: "cx", harness: "codex", settings: {} });
});

test("목록에 없는 모델·추론 강도로는 열거나 바꾸지 못한다", async () => {
  const t = await setup();
  const bad = [{ model: "없는모델" }, { model: "haiku", effort: "high" }, { model: "opus", effort: "max" }];
  for (const settings of bad) {
    await expect(t.route({ type: "chat.open", harness: "claude", chatId: "n", settings })).rejects.toThrow("고를 수 없는");
    await expect(t.route({ type: "chat.configure", settings })).rejects.toThrow("고를 수 없는");
  }
  await expect(t.route({ type: "chat.open", harness: "codex", chatId: "n", settings: { model: "opus" } })).rejects.toThrow("고를 수 없는 모델");
  await expect(t.route({ type: "chat.configure", chatId: "없음", settings: { model: "opus" } })).rejects.toThrow("열려 있지 않습니다");
  expect(t.opened).toEqual(["claude"]);
  expect(t.configured).toEqual([]);
});

test("폰이 모델을 바꿔도 맥에서 정한 권한 모드는 그대로다", async () => {
  const t = await setup();
  await t.c.handle({ type: "chat.configure", settings: { model: "haiku", permissionMode: "plan" }, chatId: "main" });
  // 맥에서 바꾼 모델을 폰도 안다.
  expect(t.phone.at(-1)).toMatchObject({ type: "chat.settings", settings: { model: "haiku" } });
  await t.route({ type: "chat.configure", settings: { model: "opus" } });
  expect(t.configured.at(-1)).toEqual({ model: "opus", permissionMode: "plan" });
  await t.route({ type: "chat.configure", settings: {} });
  expect(t.configured.at(-1)).toEqual({ permissionMode: "plan" });
});

test("폰이 슬래시 명령 목록을 받는다", async () => {
  const t = await setup();
  await t.route({ type: "commands.list" });
  const m = t.phone.at(-1) as Extract<ServerMsg, { type: "commands" }>;
  expect(m.type).toBe("commands");
  expect(m.list.map((x) => x.name)).toContain("compact");
});

test("스냅샷에 채팅마다 마지막 목표가 실리고, 닫힌 폴더의 목표는 빠진다", async () => {
  const t = await setup();
  const goal = (id: string, createdAt: number, workspaceId = t.dir) => ({ id, workspaceId, chatId: "main", text: id, log: [], status: "waiting-user", question: "뭘로?", createdAt }) as unknown as Goal;
  const send = (t.c as unknown as { send(m: ServerMsg): void }).send;
  send({ type: "goal.list", workspaceId: t.dir, goals: [goal("old", 1), goal("new", 2)] });
  send({ type: "goal.update", goal: goal("other", 3, "/닫힘") });
  expect(t.hub.snapshot()[0]!.goals!.map((g) => g.id)).toEqual(["new"]);
  expect(t.phone.filter((m) => m.type.startsWith("goal.")).map((m) => m.type)).toEqual(["goal.list", "goal.update"]);
});

test("폰이 붙인 번호는 chat.user로 돌아오고, 응답 중이라 거절된 메시지는 들어간 것으로 치지 않는다", async () => {
  const t = await setup();
  const [a, b] = ["0f8fad5b-d9cb-469f-a165-70867728950e", "0f8fad5b-d9cb-469f-a165-70867728950f"];
  let go = () => {};
  t.block(new Promise<void>((r) => (go = r)));
  const first = t.route({ type: "chat.send", text: "첫째", sendId: a });
  await Bun.sleep(10);
  expect(t.phone.find((m) => m.type === "chat.user")).toMatchObject({ text: "첫째", sendId: a });
  await expect(t.route({ type: "chat.send", text: "둘째", sendId: b })).rejects.toThrow("이전 응답이 끝나지 않았습니다");
  await t.route({ type: "chat.send", text: "첫째", sendId: a });
  go();
  await first;
  expect(t.hub.sent([a, b])).toEqual([a]);
  await t.route({ type: "chat.send", text: "둘째", sendId: b });
  expect(t.chat()!.items.flatMap((i) => (i.type === "user" ? [i.text] : []))).toEqual(["첫째", "둘째"]);
  expect(t.sentImages).toHaveLength(2);
});

test("원격 제어를 허용한 폰은 권한 모드를 바꾸고, 그 모드가 맥과 스냅샷에 보인다", async () => {
  const t = await setup();
  const connId = t.hub.snapshot()[0]!.connId;
  const configure = (settings: ChatSettings) => t.hub.route(connId, { type: "chat.configure", workspaceId: t.dir, chatId: "main", settings }, { control: true });
  await configure({ permissionMode: "bypassPermissions" });
  expect(t.configured.at(-1)).toEqual({ permissionMode: "bypassPermissions" });
  expect(t.chat()).toMatchObject({ permissionMode: "bypassPermissions" });
  expect(t.mac.filter((m) => m.type === "chat.settings").at(-1)).toMatchObject({ settings: { permissionMode: "bypassPermissions" } });
  // 모델만 바꾸면 권한 모드는 그대로다.
  await t.route({ type: "chat.configure", settings: { model: "haiku" } });
  expect(t.configured.at(-1)).toEqual({ model: "haiku", permissionMode: "bypassPermissions" });
  expect(t.hub.snapshot()[0]!.agents!.find((a) => a.id === "claude")!.permissionModes).toEqual(["default", "bypassPermissions"]);
});

test("원격 제어를 허용한 폰은 목표를 시작하고, 실패는 그 폰에 알린다", async () => {
  const goals = new GoalStore(path.join(tmp, "goals"));
  const t = await setup({ goals, judge: () => new Promise<never>(() => {}) });
  const connId = t.hub.snapshot()[0]!.connId;
  const start = () => t.hub.route(connId, { type: "goal.start", workspaceId: t.dir, chatId: "main", text: "할 일", startAt: Date.now() + 3_600_000 }, { control: true });
  await start();
  expect(t.phone.filter((m) => m.type === "goal.update").at(-1)).toMatchObject({ goal: { text: "할 일", status: "scheduled" } });
  await expect(start()).rejects.toThrow("이미 진행 중인 목표");
  expect(t.mac.some((m) => m.type === "error")).toBe(false);
  await t.c.close();
});

test("맥이 물으면 결과는 맥 창에만 온다", async () => {
  const t = await setup();
  await t.c.handle({ type: "chat.send", text: "해 줘" });
  const before = t.phone.length;
  await t.c.handle({ type: "chat.tool", workspaceId: t.dir, chatId: "main", id: "t1" });
  expect(t.mac.at(-1)).toEqual({ type: "chat.tool", workspaceId: t.dir, chatId: "main", id: "t1", name: "Bash", input: { command: "ls" }, output: "결과글" });
  expect(t.phone).toHaveLength(before);
});
