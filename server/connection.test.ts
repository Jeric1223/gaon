import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoadedPack } from "../shared/pack";
import type { ChatEvent, ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import type { OpenSessionOptions } from "./harness/manager";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "conn-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const pack: LoadedPack = {
  dir: "",
  manifest: {
    id: "fin", name: "Fin", description: "d", onboarding: [], tabs: [], summary: [],
    secrets: ["TOSS_KEY"], guard: "finance",
    mcp: { toss: { command: "npx", args: ["-y", "@soehd0889/tossinvest-mcp"], env: ["TOSS_KEY"], tools: { get_price: "read", submit: "commit" } } },
  },
};
const plain: LoadedPack = { dir: "", manifest: { id: "p", name: "P", description: "", onboarding: [], tabs: [], summary: [] } };

function setup(over: Partial<ConnectionDeps> = {}) {
  const sent: ServerMsg[] = [];
  const calls = { gateway: 0, gatewayClosed: 0, opened: [] as OpenSessionOptions[], sessionClosed: 0, images: [] as unknown[] };
  const secretMap = new Map<string, string>();
  const deps: ConnectionDeps = {
    packs: [pack, plain],
    secrets: { get: async (n) => secretMap.get(n), set: async (n, v) => void secretMap.set(n, v) },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "claude login", installHint: "" }],
      open: (o) => {
        calls.opened.push(o);
        return {
          async *send(text: string, images?: unknown): AsyncGenerator<ChatEvent> {
            calls.images.push(images);
            yield { type: "text", text: `echo:${text}` };
            yield { type: "done" };
          },
          interrupt: async () => {},
          close: async () => void calls.sessionClosed++,
        };
      },
    },
    startGateway: async () => {
      calls.gateway++;
      return {
        url: "http://127.0.0.1:1/mcp", headers: { authorization: "Bearer x" }, allowedTools: ["get_price"],
        commitExec: async () => ({}), read: async () => ({}), close: async () => void calls.gatewayClosed++,
      };
    },
    ...over,
  };
  const c = new Connection((m) => sent.push(m), deps);
  return { c, sent, calls, secretMap };
}
const ws = async () => {
  const dir = path.join(tmp, "ws");
  await mkdir(dir);
  return dir;
};
const last = (sent: ServerMsg[], type: string) => sent.filter((m) => m.type === type).at(-1);

test("시작하면 팩 목록과 하네스 목록을 보낸다", async () => {
  const { c, sent } = setup();
  c.start();
  expect(last(sent, "packs")).toMatchObject({ list: [{ id: "fin" }, { id: "p" }] });
  expect(last(sent, "harnesses")).toMatchObject({ list: [{ id: "claude" }] });
});

test("팩 없이도 workspace.open은 workspace.ready를 보낸다", async () => {
  const { c, sent } = setup();
  const dir = await ws();
  await c.handle({ type: "workspace.open", dir });
  expect(last(sent, "workspace.ready")).toMatchObject({ dir });
  expect(last(sent, "error")).toBeUndefined();
});

test("팩을 고르기 전 workspace.create는 error (템플릿이 팩에 있다)", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "workspace.create", dir: await ws() });
  expect(last(sent, "error")).toBeTruthy();
});

test("팩 없는 chat.open: 게이트웨이 없이 세션을 연다", async () => {
  const { c, sent, calls } = setup();
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(0);
  expect(calls.opened[0]).toMatchObject({ harness: "claude" });
  expect(calls.opened[0]!.mcp).toBeUndefined();
  expect(calls.opened[0]!.gateway).toBeUndefined();
  expect(last(sent, "chat.ready")).toBeTruthy();
});

test("pack.select는 열려 있는 워크스페이스를 유지하고 열린 세션은 닫는다", async () => {
  const { c, sent, calls } = setup();
  const dir = await ws();
  await c.handle({ type: "workspace.open", dir });
  await c.handle({ type: "chat.open", harness: "claude" });
  await c.handle({ type: "pack.select", packId: "p" });
  expect(calls.sessionClosed).toBe(1);
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.opened).toHaveLength(2);
  expect(last(sent, "error")).toBeUndefined();
});

test("pack.select는 매니페스트와 저장된 비밀 이름을 보낸다", async () => {
  const { c, sent, secretMap } = setup();
  secretMap.set("fin:TOSS_KEY", "v");
  await c.handle({ type: "pack.select", packId: "fin" });
  expect(last(sent, "pack")).toMatchObject({ manifest: { id: "fin" } });
  expect(last(sent, "secrets")).toEqual({ type: "secrets", names: ["TOSS_KEY"] });
});

test("pack.select null은 팩을 해제하고 열린 세션을 닫는다", async () => {
  const { c, sent, calls } = setup();
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "pack.select", packId: "fin" });
  await c.handle({ type: "chat.open", harness: "claude" });
  await c.handle({ type: "pack.select", packId: null });
  expect(calls.sessionClosed).toBe(1);
  expect(last(sent, "pack")).toEqual({ type: "pack", manifest: null });
  expect(last(sent, "secrets")).toEqual({ type: "secrets", names: [] });
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.opened.at(-1)!.mcp).toBeUndefined();
});

test("secret.set은 선언된 이름만 받고 값은 응답에 싣지 않는다", async () => {
  const { c, sent, secretMap } = setup();
  await c.handle({ type: "pack.select", packId: "fin" });
  await c.handle({ type: "secret.set", name: "OTHER", value: "x" });
  expect(secretMap.size).toBe(0);
  expect(last(sent, "error")).toBeTruthy();
  await c.handle({ type: "secret.set", name: "TOSS_KEY", value: "topsecret" });
  expect(secretMap.get("fin:TOSS_KEY")).toBe("topsecret");
  expect(JSON.stringify(sent)).not.toContain("topsecret");
});

test("chat.open: 게이트웨이를 띄우고 세션에 게이트웨이 접속 정보만 준다", async () => {
  const { c, sent, calls } = setup();
  await c.handle({ type: "pack.select", packId: "fin" });
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(1);
  expect(calls.opened[0]!.gateway).toMatchObject({ url: "http://127.0.0.1:1/mcp", allowedTools: ["get_price"] });
  expect(last(sent, "chat.ready")).toBeTruthy();
});

test("chat.open: .mcp.json이 토스를 직접 노출하면 게이트웨이도 세션도 열지 않고 사유를 보낸다", async () => {
  const { c, sent, calls } = setup();
  const dir = await ws();
  await writeFile(path.join(dir, ".mcp.json"), JSON.stringify({ mcpServers: { t: { command: "npx", args: ["-y", "@soehd0889/tossinvest-mcp"] } } }));
  await c.handle({ type: "pack.select", packId: "fin" });
  await c.handle({ type: "workspace.open", dir });
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(0);
  expect(calls.opened.length).toBe(0);
  expect(last(sent, "chat.event")).toMatchObject({ event: { type: "error", kind: "refused" } });
  expect(last(sent, "chat.ready")).toBeUndefined();
});

test("MCP가 없는 팩은 게이트웨이 없이 세션을 연다", async () => {
  const { c, calls } = setup();
  await c.handle({ type: "pack.select", packId: "p" });
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(0);
  expect(calls.opened[0]!.gateway).toBeUndefined();
});

test("chat.send는 세션 이벤트를 chat.event로 중계한다", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "pack.select", packId: "p" });
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "chat.open", harness: "claude" });
  await c.handle({ type: "chat.send", text: "hi" });
  const ev = sent.filter((m) => m.type === "chat.event").map((m) => (m as { event: ChatEvent }).event);
  // 첫 메시지에는 마커 안내가 앞에 붙으므로 원문 포함 여부만 본다(붙는 규칙은 maker/connection.test.ts).
  expect(ev).toHaveLength(2);
  expect((ev[0] as { text: string }).text).toEndWith("hi");
  expect(ev[1]).toEqual({ type: "done" });
});

test("chat.send의 첨부 이미지는 세션에 그대로 넘긴다", async () => {
  const { c, calls } = setup();
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "chat.open", harness: "claude" });
  const images = [{ data: "aGk=", mediaType: "image/png" }];
  await c.handle({ type: "chat.send", text: "이거 봐", images });
  expect(calls.images.at(-1)).toEqual(images);
});

test("세션이 없을 때 chat.send는 error", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "chat.send", text: "hi" });
  expect(last(sent, "error")).toBeTruthy();
});

test("권한 요청은 permission.request로 나가고 answer로 해소된다", async () => {
  const { c, sent, calls } = setup();
  await c.handle({ type: "pack.select", packId: "p" });
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "chat.open", harness: "claude" });
  const p = calls.opened[0]!.askPermission({ tool: "Bash", input: { cmd: "ls" } });
  const req = last(sent, "permission.request") as Extract<ServerMsg, { type: "permission.request" }>;
  expect(req.tool).toBe("Bash");
  await c.handle({ type: "permission.answer", id: req.id, allow: true });
  expect(await p).toEqual({ allow: true });
});

test("질문 응답(answers)은 세션까지 그대로 전달하고, 문자열 맵이 아니면 error", async () => {
  const { c, sent, calls } = setup();
  await c.handle({ type: "pack.select", packId: "p" });
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "chat.open", harness: "claude" });
  const p = calls.opened[0]!.askPermission({ tool: "AskUserQuestion", input: { questions: [] } });
  const req = last(sent, "permission.request") as Extract<ServerMsg, { type: "permission.request" }>;
  await c.handle({ type: "permission.answer", id: req.id, allow: true, answers: { "어느 쪽?": 1 } as never });
  expect(last(sent, "error")).toBeDefined();
  await c.handle({ type: "permission.answer", id: req.id, allow: true, answers: { "어느 쪽?": "A" } });
  expect(await p).toEqual({ allow: true, answers: { "어느 쪽?": "A" } });
});

test("알 수 없는 권한 id 응답은 무시한다", async () => {
  const { c } = setup();
  await c.handle({ type: "permission.answer", id: "nope", allow: true });
});

test("연결을 닫으면 대기 중인 권한은 거부되고 세션·게이트웨이가 닫힌다", async () => {
  const { c, calls } = setup();
  await c.handle({ type: "pack.select", packId: "fin" });
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "chat.open", harness: "claude" });
  const p = calls.opened[0]!.askPermission({ tool: "Bash" });
  await c.close();
  expect(await p).toEqual({ allow: false });
  expect(calls.sessionClosed).toBe(1);
  expect(calls.gatewayClosed).toBe(1);
});

test("chat.open을 다시 하면 이전 세션과 게이트웨이를 먼저 닫는다", async () => {
  const { c, calls } = setup();
  await c.handle({ type: "pack.select", packId: "fin" });
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "chat.open", harness: "claude" });
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.sessionClosed).toBe(1);
  expect(calls.gatewayClosed).toBe(1);
  expect(calls.gateway).toBe(2);
});

test("data.get: 워크스페이스의 소스를 읽어 data.result로 돌려준다", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "pack.select", packId: "p" });
  const dir = await ws();
  await writeFile(path.join(dir, "s.csv"), "a,b\n1,2\n");
  await c.handle({ type: "workspace.open", dir });
  await c.handle({ type: "data.get", source: "s.csv" });
  expect(last(sent, "data.result")).toEqual({ type: "data.result", source: "s.csv", data: { kind: "csv", rows: [{ a: "1", b: "2" }] } });
});

test("data.get: 없는 파일은 data null, 밖 경로는 error 필드", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "pack.select", packId: "p" });
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "data.get", source: "nope.csv" });
  expect(last(sent, "data.result")).toEqual({ type: "data.result", source: "nope.csv", data: null });
  await c.handle({ type: "data.get", source: "../x" });
  expect((last(sent, "data.result") as { error?: string }).error).toContain("워크스페이스 밖");
});

test("fs.list: 워크스페이스 없이 절대 경로의 하위 폴더만 돌려준다", async () => {
  const { c, sent } = setup();
  await mkdir(path.join(tmp, "d"));
  await writeFile(path.join(tmp, "f.txt"), "x");
  await c.handle({ type: "fs.list", path: tmp });
  const r = last(sent, "fs.result") as Extract<ServerMsg, { type: "fs.result" }>;
  expect(r.path).toBe(path.resolve(tmp));
  expect(r.entries).toEqual([{ name: "d", kind: "dir" }]);
  expect(r.error).toBeUndefined();
});

test("files.list: 폴더 목록을 files.result로, 밖 경로는 error 필드", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "pack.select", packId: "p" });
  const dir = await ws();
  await mkdir(path.join(dir, "r"));
  await writeFile(path.join(dir, "r/a.md"), "");
  await c.handle({ type: "workspace.open", dir });
  await c.handle({ type: "files.list", dir: "r" });
  expect(last(sent, "files.result")).toEqual({ type: "files.result", dir: "r", names: ["a.md"] });
  await c.handle({ type: "files.list", dir: "../" });
  expect((last(sent, "files.result") as { error?: string }).error).toContain("워크스페이스 밖");
});

test("entry.get: 팩 폴더 안의 위젯 HTML만 읽는다(밖 경로·팩 미선택은 거부)", async () => {
  const packDir = path.join(tmp, "pk");
  await mkdir(path.join(packDir, "widgets"), { recursive: true });
  await writeFile(path.join(packDir, "widgets/w.html"), "<p>hi</p>");
  await writeFile(path.join(tmp, "secret.txt"), "s");
  const custom: LoadedPack = { dir: packDir, manifest: { ...plain.manifest, id: "c" } };
  const { c, sent } = setup({ packs: [custom] });
  await c.handle({ type: "entry.get", entry: "widgets/w.html" });
  expect(last(sent, "error")).toBeTruthy();
  await c.handle({ type: "pack.select", packId: "c" });
  await c.handle({ type: "entry.get", entry: "widgets/w.html" });
  expect(last(sent, "entry.result")).toEqual({ type: "entry.result", entry: "widgets/w.html", html: "<p>hi</p>" });
  await c.handle({ type: "entry.get", entry: "../secret.txt" });
  expect(last(sent, "entry.result")).toMatchObject({ entry: "../secret.txt", error: expect.stringContaining("팩 폴더 밖") });
});

// C3: 비밀값은 팩 id로 분리한다. 다른 팩(예: 에이전트가 만든 위장 팩)이 같은 이름의 비밀을 읽을 수 없어야 한다.
test("이름만 같은 전역·타 팩 비밀은 이 팩의 비밀로 보이지 않는다", async () => {
  const { c, sent, secretMap } = setup();
  secretMap.set("TOSS_KEY", "global");
  secretMap.set("other:TOSS_KEY", "other-pack");
  await c.handle({ type: "pack.select", packId: "fin" });
  expect(last(sent, "secrets")).toEqual({ type: "secrets", names: [] });
});

test("게이트웨이에는 팩 id로 한정된 비밀 저장소만 넘긴다", async () => {
  let gwSecrets: { get(n: string): Promise<string | undefined> } | undefined;
  const { c, secretMap } = setup({
    startGateway: async (o) => {
      gwSecrets = o.secrets;
      return { url: "http://127.0.0.1:1/mcp", headers: {}, allowedTools: [], commitExec: async () => ({}), read: async () => ({}), close: async () => {} };
    },
  });
  secretMap.set("TOSS_KEY", "global");
  secretMap.set("fin:TOSS_KEY", "mine");
  await c.handle({ type: "pack.select", packId: "fin" });
  await c.handle({ type: "workspace.open", dir: await ws() });
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(await gwSecrets!.get("TOSS_KEY")).toBe("mine");
});

test("usage.get: 조회 결과가 있으면 usage로 보내고, null이면 보내지 않는다", async () => {
  let result: { fiveHour?: number } | null = { fiveHour: 42 };
  const { c, sent } = setup({ usage: async () => result });
  await c.handle({ type: "usage.get" });
  expect(last(sent, "usage")).toEqual({ type: "usage", claude: { fiveHour: 42 } });
  result = null;
  const before = sent.length;
  await c.handle({ type: "usage.get" });
  expect(sent.length).toBe(before);
});

test("history.list는 워크스페이스 폴더의 지난 세션을, resume으로 연 채팅은 지난 대화를 보내고 안내문을 다시 붙이지 않는다", async () => {
  const asked: string[] = [];
  const { c, sent, calls } = setup({
    history: {
      list: async (cwd) => (asked.push(cwd), [{ id: "s1", title: "지난 대화", updatedAt: 1 }]),
      read: async (_cwd, id) => (id === "s1" ? { items: [{ type: "user", text: "q" }, { type: "text", text: "a" }] } : null),
    },
  });
  await c.handle({ type: "workspace.open", dir: await ws() });
  const ready = last(sent, "workspace.ready") as Extract<ServerMsg, { type: "workspace.ready" }>;
  await c.handle({ type: "history.list", workspaceId: ready.workspaceId });
  expect(asked).toEqual([ready.dir]);
  expect(last(sent, "history")).toEqual({ type: "history", workspaceId: ready.workspaceId, sessions: [{ id: "s1", title: "지난 대화", updatedAt: 1 }] });

  await c.handle({ type: "chat.open", harness: "claude", workspaceId: ready.workspaceId, chatId: "c9", resume: "s1" });
  expect(calls.opened.at(-1)?.resume).toBe("s1");
  expect(last(sent, "chat.transcript")).toEqual({ type: "chat.transcript", workspaceId: ready.workspaceId, chatId: "c9", items: [{ type: "user", text: "q" }, { type: "text", text: "a" }] });
  await c.handle({ type: "chat.send", text: "이어서", workspaceId: ready.workspaceId, chatId: "c9" });
  expect(last(sent, "chat.event")).toMatchObject({ event: { type: "done" } });
  expect(sent.filter((m) => m.type === "chat.event").some((m) => m.type === "chat.event" && m.event.type === "text" && m.event.text === "echo:이어서")).toBe(true);
});

test("commands.list는 워크스페이스의 / 메뉴 항목을 보낸다", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "workspace.open", dir: await ws() });
  const ready = last(sent, "workspace.ready") as Extract<ServerMsg, { type: "workspace.ready" }>;
  await c.handle({ type: "commands.list", workspaceId: ready.workspaceId });
  const m = last(sent, "commands") as Extract<ServerMsg, { type: "commands" }>;
  expect(m.workspaceId).toBe(ready.workspaceId);
  expect(m.list.some((x) => x.name === "compact" && x.kind === "harness")).toBe(true);
});

test("git.status는 저장소가 아니면 status null, git.diff는 파일 diff를 보낸다", async () => {
  const { c, sent } = setup();
  const dir = await ws();
  await c.handle({ type: "workspace.open", dir });
  const ready = last(sent, "workspace.ready") as Extract<ServerMsg, { type: "workspace.ready" }>;
  await c.handle({ type: "git.status", workspaceId: ready.workspaceId });
  expect(last(sent, "git")).toEqual({ type: "git", workspaceId: ready.workspaceId, status: null });

  const run = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: ready.workspaceId });
  run("init");
  await Bun.write(path.join(ready.workspaceId, "a.txt"), "1\n");
  run("add", ".");
  run("commit", "-m", "i");
  await Bun.write(path.join(ready.workspaceId, "a.txt"), "2\n");
  await c.handle({ type: "git.status", workspaceId: ready.workspaceId });
  const g = last(sent, "git") as Extract<ServerMsg, { type: "git" }>;
  expect(g.status?.files).toEqual([{ path: "a.txt", xy: " M" }]);
  await c.handle({ type: "git.diff", workspaceId: ready.workspaceId, path: "a.txt" });
  expect(last(sent, "git.diff")).toMatchObject({ type: "git.diff", workspaceId: ready.workspaceId, path: "a.txt", diff: { added: 1, removed: 1 } });
});

test("tree.list는 폴더 목록을, file.view는 파일 내용을, 밖 경로는 error를 보낸다", async () => {
  const { c, sent } = setup();
  const dir = await ws();
  await mkdir(path.join(dir, "src"));
  await writeFile(path.join(dir, "a.md"), "hi");
  await c.handle({ type: "workspace.open", dir });
  const ready = last(sent, "workspace.ready") as Extract<ServerMsg, { type: "workspace.ready" }>;
  await c.handle({ type: "tree.list", workspaceId: ready.workspaceId, dir: "" });
  expect(last(sent, "tree")).toEqual({ type: "tree", workspaceId: ready.workspaceId, dir: "", names: ["src/", "a.md"] });
  await c.handle({ type: "file.view", workspaceId: ready.workspaceId, path: "a.md" });
  expect(last(sent, "file.view")).toEqual({ type: "file.view", workspaceId: ready.workspaceId, path: "a.md", view: { kind: "text", text: "hi", size: 2 } });
  await c.handle({ type: "file.view", workspaceId: ready.workspaceId, path: "../x" });
  expect(last(sent, "file.view")).toMatchObject({ path: "../x", error: expect.stringContaining("워크스페이스 밖") });
  await c.handle({ type: "tree.list", workspaceId: ready.workspaceId, dir: "../" });
  expect(last(sent, "tree")).toMatchObject({ dir: "../", names: [], error: expect.stringContaining("워크스페이스 밖") });
});

test("files.all은 빠른 열기용 전체 파일 목록을 보낸다", async () => {
  const { c, sent } = setup();
  const dir = await ws();
  await mkdir(path.join(dir, "src"));
  await writeFile(path.join(dir, "src/b.ts"), "");
  await c.handle({ type: "workspace.open", dir });
  const ready = last(sent, "workspace.ready") as Extract<ServerMsg, { type: "workspace.ready" }>;
  await c.handle({ type: "files.all", workspaceId: ready.workspaceId });
  expect(last(sent, "files.all")).toEqual({ type: "files.all", workspaceId: ready.workspaceId, paths: ["src/b.ts"] });
});
