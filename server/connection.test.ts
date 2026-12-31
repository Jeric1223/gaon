import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoadedPack } from "../shared/pack";
import type { ChatEvent, ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import { skillFingerprint } from "./skills/store";
import type { OpenSessionOptions } from "./harness/manager";
import { mcpFingerprint, TrustStore } from "./packs/trust";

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
/** 워크스페이스를 열고 packId가 있으면 팩을 붙인다. dir을 주면 그 폴더를 연다. */
async function open(c: Connection, packId?: string, dir?: string) {
  const d = dir ?? (await ws());
  await c.handle({ type: "workspace.open", dir: d });
  if (packId) await c.handle({ type: "pack.attach", workspaceId: d, packId });
  return d;
}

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

test("없는 팩으로 workspace.create는 error", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "workspace.create", dir: await ws(), packId: "nope" });
  expect(last(sent, "error")).toBeTruthy();
});

test("팩 없는 chat.open: 게이트웨이 없이 세션을 연다", async () => {
  const { c, sent, calls } = setup();
  await open(c);
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(0);
  expect(calls.opened[0]).toMatchObject({ harness: "claude" });
  expect(calls.opened[0]!.mcp).toBeUndefined();
  expect(calls.opened[0]!.gateway).toBeUndefined();
  expect(last(sent, "chat.ready")).toBeTruthy();
});

test("chat.open fork: 지난 세션을 갈라 새 세션으로 연다(Claude만)", async () => {
  const { c, sent, calls } = setup();
  await open(c);
  await c.handle({ type: "chat.open", harness: "claude", chatId: "c2", resume: "s1", fork: true });
  expect(calls.opened.at(-1)).toMatchObject({ harness: "claude", resume: "s1", fork: true });
  await c.handle({ type: "chat.open", harness: "codex", chatId: "c3", resume: "s1", fork: true });
  expect(last(sent, "error")).toMatchObject({ message: expect.stringContaining("Claude") });
  expect(calls.opened.length).toBe(1);
  expect(last(sent, "chat.ready")).toMatchObject({ chatId: "c2" });
});

test("pack.attach는 그 워크스페이스의 열린 세션을 닫고 매니페스트·비밀 이름을 workspaceId와 함께 보낸다", async () => {
  const { c, sent, calls, secretMap } = setup();
  secretMap.set("fin:TOSS_KEY", "v");
  const dir = await open(c);
  await c.handle({ type: "chat.open", harness: "claude" });
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "fin" });
  expect(calls.sessionClosed).toBe(1);
  expect(last(sent, "pack")).toMatchObject({ workspaceId: dir, manifest: { id: "fin" } });
  expect(last(sent, "secrets")).toEqual({ type: "secrets", workspaceId: dir, packId: "fin", names: ["TOSS_KEY"] });
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(1);
});

test("pack.create는 빈 팩을 승인 창 없이 붙이고, 빈 이름은 error, 이미 팩이 있어도 하나 더 붙는다", async () => {
  const { c, sent } = setup();
  const dir = await open(c);
  await c.handle({ type: "pack.create", workspaceId: dir, name: "  " });
  expect((last(sent, "error") as { message: string }).message).toContain("팩 이름");
  await c.handle({ type: "pack.create", workspaceId: dir, name: "부동산 관리" });
  const m = (last(sent, "pack") as { manifest: LoadedPack["manifest"] }).manifest;
  expect(m).toMatchObject({ name: "부동산 관리", tabs: [{ id: "dashboard", title: "대시보드", widgets: [{ type: "custom", entry: "widgets/dashboard.html", permissions: ["chat.open"] }] }] });
  expect(m.id).toMatch(/^my-[a-z0-9]+$/);
  expect(m.mcp).toBeUndefined();
  expect(last(sent, "pack.confirm")).toBeUndefined();
  expect(await readFile(path.join(dir, `.gaon/packs/${m.id}/widgets/dashboard.html`), "utf8")).toContain("gaon.openChat()");
  await c.handle({ type: "pack.create", workspaceId: dir, name: "또" });
  const second = (last(sent, "pack") as { manifest: LoadedPack["manifest"] }).manifest;
  expect(second.name).toBe("또");
  expect(second.id).not.toBe(m.id);
});

test("팩이 붙은 폴더를 다시 열면 workspace.ready 뒤에 pack을 보낸다", async () => {
  const trust = new TrustStore(); // 실제 앱처럼 연결들이 승인 기록을 같이 쓴다
  const first = setup({ trust });
  const dir = await open(first.c, "fin");
  await first.c.close();
  const { c, sent } = setup({ trust });
  await open(c, undefined, dir);
  const types = sent.map((m) => m.type);
  expect(types.indexOf("pack")).toBeGreaterThan(types.indexOf("workspace.ready"));
  expect(last(sent, "pack")).toMatchObject({ workspaceId: dir, manifest: { id: "fin" } });
  await c.close();
});

test("pack.attach: 없는 팩·같은 팩 중복은 error, 다른 팩은 하나 더 붙는다", async () => {
  const { c, sent } = setup();
  const dir = await open(c, "fin");
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "nope" });
  expect((last(sent, "error") as { message: string }).message).toContain("없는 팩");
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "fin" });
  expect((last(sent, "error") as { message: string }).message).toContain("이미 붙어");
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "p" });
  expect(last(sent, "pack")).toMatchObject({ workspaceId: dir, packId: "p", manifest: { id: "p" } });
});

test("pack.detach: 그 팩 폴더만 지우고 열린 세션을 닫고 pack.detached를 보낸다. 다른 팩은 남고, 같은 팩을 다시 붙일 수 있다", async () => {
  const { c, sent, calls } = setup();
  const dir = await open(c, "fin");
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "p" });
  await c.handle({ type: "chat.open", harness: "claude" });
  await c.handle({ type: "pack.detach", workspaceId: dir, packId: "fin" });
  expect(last(sent, "pack.detached")).toEqual({ type: "pack.detached", workspaceId: dir, packId: "fin" });
  expect(calls.sessionClosed).toBe(1);
  expect(await stat(path.join(dir, ".gaon/packs/fin")).catch(() => null)).toBeNull();
  expect(await stat(path.join(dir, ".gaon/packs/p/pack.json"))).toBeTruthy();
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "fin" });
  expect(last(sent, "pack")).toMatchObject({ packId: "fin" });
});

test("pack.detach: 붙지 않은 팩은 error이고 아무것도 지우지 않는다", async () => {
  const { c, sent } = setup();
  const dir = await open(c, "fin");
  await c.handle({ type: "pack.detach", workspaceId: dir, packId: "p" });
  expect((last(sent, "error") as { message: string }).message).toContain("붙지 않은 팩");
  expect(await stat(path.join(dir, ".gaon/packs/fin/pack.json"))).toBeTruthy();
});

test("팩 없는 폴더를 열면 manifest:null인 pack을 보내 화면이 '아직 모름'과 '없음'을 구분하게 한다", async () => {
  const { c, sent } = setup();
  const dir = await open(c);
  expect(last(sent, "pack")).toMatchObject({ workspaceId: dir, manifest: null });
  expect((last(sent, "pack") as { error?: string }).error).toBeUndefined();
});

test("워크스페이스 두 개 중 팩이 붙은 쪽에서 연 채팅만 게이트웨이를 받는다", async () => {
  const { c, sent, calls, secretMap } = setup();
  secretMap.set("fin:TOSS_KEY", "k");
  const a = path.join(tmp, "a");
  const b = path.join(tmp, "b");
  await mkdir(a);
  await mkdir(b);
  await open(c, "fin", a);
  await open(c, undefined, b);
  // 팩 없는 b에는 "확인했더니 없다"는 manifest:null만 간다.
  const packs = sent.filter((m): m is Extract<ServerMsg, { type: "pack" }> => m.type === "pack");
  expect(packs.map((m) => [m.workspaceId, m.manifest?.id ?? null])).toEqual([[a, null], [a, "fin"], [b, null]]);
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: b });
  expect(calls.gateway).toBe(0);
  expect(calls.opened.at(-1)!.mcp).toBeUndefined();
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: a });
  expect(calls.gateway).toBe(1);
  expect(calls.opened.at(-1)!.mcp).toBeDefined();
});

test("secret.set은 선언된 이름만 받고 값은 응답에 싣지 않는다", async () => {
  const { c, sent, secretMap } = setup();
  await open(c, "fin");
  await c.handle({ type: "secret.set", name: "OTHER", value: "x" });
  expect(secretMap.size).toBe(0);
  expect(last(sent, "error")).toBeTruthy();
  await c.handle({ type: "secret.set", name: "TOSS_KEY", value: "topsecret" });
  expect(secretMap.get("fin:TOSS_KEY")).toBe("topsecret");
  expect(JSON.stringify(sent)).not.toContain("topsecret");
});

test("chat.open: 게이트웨이를 띄우고 세션에 게이트웨이 접속 정보만 준다", async () => {
  const { c, sent, calls, secretMap } = setup();
  secretMap.set("fin:TOSS_KEY", "k");
  await open(c, "fin");
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(1);
  expect(calls.opened[0]!.gateway).toMatchObject({ url: "http://127.0.0.1:1/mcp", allowedTools: ["get_price"] });
  expect(last(sent, "chat.ready")).toBeTruthy();
});

test("chat.open: .mcp.json이 토스를 직접 노출하면 게이트웨이도 세션도 열지 않고 사유를 보낸다", async () => {
  const { c, sent, calls } = setup();
  const dir = await ws();
  await writeFile(path.join(dir, ".mcp.json"), JSON.stringify({ mcpServers: { t: { command: "npx", args: ["-y", "@soehd0889/tossinvest-mcp"] } } }));
  await open(c, "fin", dir);
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(0);
  expect(calls.opened.length).toBe(0);
  expect(last(sent, "chat.event")).toMatchObject({ event: { type: "error", kind: "refused" } });
  expect(last(sent, "chat.ready")).toBeUndefined();
});

test("MCP가 없는 팩은 게이트웨이 없이 세션을 연다", async () => {
  const { c, calls } = setup();
  await open(c, "p");
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(0);
  expect(calls.opened[0]!.gateway).toBeUndefined();
});

test("chat.send는 세션 이벤트를 chat.event로 중계한다", async () => {
  const { c, sent } = setup();
  await open(c, "p");
  await c.handle({ type: "chat.open", harness: "claude" });
  await c.handle({ type: "chat.send", text: "hi" });
  const ev = sent.filter((m) => m.type === "chat.event").map((m) => (m as { event: ChatEvent }).event);
  // 첫 메시지에는 마커 안내가 앞에 붙으므로 원문 포함 여부만 본다(붙는 규칙은 maker/connection.test.ts).
  expect(ev).toHaveLength(2);
  expect((ev[0] as { text: string }).text).toEndWith("hi");
  expect(ev[1]).toEqual({ type: "done" });
});

test("팩 워크스페이스의 첫 메시지에만 팩 편집 규약을 붙인다", async () => {
  const { c, sent } = setup();
  const texts = () => sent.filter((m) => m.type === "chat.event").map((m) => (m as { event: { text?: string } }).event.text).filter(Boolean) as string[];
  const dir = await open(c, "fin");
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir });
  await c.handle({ type: "chat.send", text: "1번", workspaceId: dir });
  await c.handle({ type: "chat.send", text: "2번", workspaceId: dir });
  expect(texts()[0]).toContain(".gaon/packs/");
  expect(texts()[0]).toContain("gaon.tool");
  expect(texts()[1]).toBe("echo:2번");
  sent.length = 0;
  const plainDir = path.join(tmp, "plain");
  await mkdir(plainDir);
  await open(c, undefined, plainDir);
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: plainDir });
  await c.handle({ type: "chat.send", text: "hi", workspaceId: plainDir });
  expect(texts()[0]).not.toContain(".gaon/packs");
  await c.close();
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
  await open(c, "p");
  await c.handle({ type: "chat.open", harness: "claude" });
  const p = calls.opened[0]!.askPermission({ tool: "Bash", input: { cmd: "ls" } });
  const req = last(sent, "permission.request") as Extract<ServerMsg, { type: "permission.request" }>;
  expect(req.tool).toBe("Bash");
  await c.handle({ type: "permission.answer", id: req.id, allow: true });
  expect(await p).toEqual({ allow: true });
});

test("질문 응답(answers)은 세션까지 그대로 전달하고, 문자열 맵이 아니면 error", async () => {
  const { c, sent, calls } = setup();
  await open(c, "p");
  await c.handle({ type: "chat.open", harness: "claude" });
  const p = calls.opened[0]!.askPermission({ tool: "AskUserQuestion", input: { questions: [] } });
  const req = last(sent, "permission.request") as Extract<ServerMsg, { type: "permission.request" }>;
  await c.handle({ type: "permission.answer", id: req.id, allow: true, answers: { "어느 쪽?": 1 } as never });
  expect(last(sent, "error")).toBeDefined();
  await c.handle({ type: "permission.answer", id: req.id, allow: true, answers: { "어느 쪽?": "A" } });
  expect(await p).toEqual({ allow: true, answers: { "어느 쪽?": "A" } });
});

test("중단하면 그 채팅이 기다리던 권한 요청을 거절하고 카드를 걷는다", async () => {
  const { c, sent, calls } = setup();
  const dir = await open(c, "p");
  await c.handle({ type: "chat.open", harness: "claude" });
  const p = calls.opened[0]!.askPermission({ tool: "Bash", input: { cmd: "ls" } });
  const req = last(sent, "permission.request") as Extract<ServerMsg, { type: "permission.request" }>;
  await c.handle({ type: "chat.interrupt", workspaceId: dir, chatId: "main" });
  expect(await p).toEqual({ allow: false });
  expect(last(sent, "permission.done")).toMatchObject({ id: req.id });
});

test("done을 받자마자 보낸 다음 메시지를 거절하지 않는다", async () => {
  const { c, sent } = setup();
  const dir = await open(c, "p");
  await c.handle({ type: "chat.open", harness: "claude" });
  const send = (text: string) => c.handle({ type: "chat.send", text, workspaceId: dir, chatId: "main" });
  // 화면의 대기열은 done을 받는 즉시 다음 것을 보낸다.
  const push = sent.push.bind(sent);
  let next: Promise<void> | undefined;
  sent.push = (...m) => {
    const n = push(...m);
    if (!next && m[0]!.type === "chat.event" && m[0]!.event.type === "done") next = send("둘");
    return n;
  };
  await send("하나");
  await next;
  expect(sent.filter((m) => m.type === "error")).toEqual([]);
  expect(sent.flatMap((m) => (m.type === "chat.event" && m.event.type === "text" ? [m.event.text] : [])).at(-1)).toEndWith("둘");
});

test("알 수 없는 권한 id 응답은 무시한다", async () => {
  const { c } = setup();
  await c.handle({ type: "permission.answer", id: "nope", allow: true });
});

test("연결을 닫으면 대기 중인 권한은 거부되고 세션·게이트웨이가 닫힌다", async () => {
  const { c, calls, secretMap } = setup();
  secretMap.set("fin:TOSS_KEY", "k");
  await open(c, "fin");
  await c.handle({ type: "chat.open", harness: "claude" });
  const p = calls.opened[0]!.askPermission({ tool: "Bash" });
  await c.close();
  expect(await p).toEqual({ allow: false });
  expect(calls.sessionClosed).toBe(1);
  expect(calls.gatewayClosed).toBe(1);
});

test("chat.open을 다시 하면 이전 세션과 게이트웨이를 먼저 닫는다", async () => {
  const { c, calls, secretMap } = setup();
  secretMap.set("fin:TOSS_KEY", "k");
  await open(c, "fin");
  await c.handle({ type: "chat.open", harness: "claude" });
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.sessionClosed).toBe(1);
  expect(calls.gatewayClosed).toBe(1);
  expect(calls.gateway).toBe(2);
});

test("data.get: 워크스페이스의 소스를 읽어 data.result로 돌려준다", async () => {
  const { c, sent } = setup();
  const dir = await ws();
  await writeFile(path.join(dir, "s.csv"), "a,b\n1,2\n");
  await open(c, "p", dir);
  await c.handle({ type: "data.get", source: "s.csv" });
  expect(last(sent, "data.result")).toEqual({ type: "data.result", source: "s.csv", data: { kind: "csv", rows: [{ a: "1", b: "2" }] } });
});

test("data.get: 없는 파일은 data null, 밖 경로는 error 필드", async () => {
  const { c, sent } = setup();
  await open(c, "p");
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
  const dir = await ws();
  await mkdir(path.join(dir, "r"));
  await writeFile(path.join(dir, "r/a.md"), "");
  await open(c, "p", dir);
  await c.handle({ type: "files.list", dir: "r" });
  expect(last(sent, "files.result")).toEqual({ type: "files.result", dir: "r", names: ["a.md"] });
  await c.handle({ type: "files.list", dir: "../" });
  expect((last(sent, "files.result") as { error?: string }).error).toContain("워크스페이스 밖");
});

test("entry.get: 워크스페이스에 붙은 팩 폴더(.gaon/packs/<id>) 안의 위젯 HTML만 읽는다", async () => {
  const packDir = path.join(tmp, "pk");
  await mkdir(path.join(packDir, "widgets"), { recursive: true });
  await writeFile(path.join(packDir, "widgets/w.html"), "<p>hi</p>");
  const custom: LoadedPack = { dir: packDir, manifest: { ...plain.manifest, id: "c" } };
  const { c, sent } = setup({ packs: [custom] });
  const dir = await open(c);
  await c.handle({ type: "entry.get", entry: "widgets/w.html" });
  expect(last(sent, "error")).toBeTruthy();
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "c" });
  // 원본을 고쳐도 워크스페이스 사본을 읽는다.
  await writeFile(path.join(packDir, "widgets/w.html"), "<p>원본</p>");
  await c.handle({ type: "entry.get", entry: "widgets/w.html" });
  expect(last(sent, "entry.result")).toEqual({ type: "entry.result", workspaceId: dir, packId: "c", entry: "widgets/w.html", html: "<p>hi</p>" });
  await c.handle({ type: "entry.get", entry: "../../secret.txt" });
  expect(last(sent, "entry.result")).toMatchObject({ entry: "../../secret.txt", error: expect.stringContaining("팩 폴더 밖") });
});

// C3: 비밀값은 팩 id로 분리한다. 다른 팩(예: 에이전트가 만든 위장 팩)이 같은 이름의 비밀을 읽을 수 없어야 한다.
test("이름만 같은 전역·타 팩 비밀은 이 팩의 비밀로 보이지 않는다", async () => {
  const { c, sent, secretMap } = setup();
  secretMap.set("TOSS_KEY", "global");
  secretMap.set("other:TOSS_KEY", "other-pack");
  const dir = await open(c, "fin");
  expect(last(sent, "secrets")).toEqual({ type: "secrets", workspaceId: dir, packId: "fin", names: [] });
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
  await open(c, "fin");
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

test("history.search는 질문을 넘겨 찾은 세션을 질문과 함께 보낸다", async () => {
  const asked: string[] = [];
  const hit = { id: "s1", title: "지난 대화", updatedAt: 1, snippet: "…redis…" };
  const { c, sent } = setup({ history: { list: async () => [], read: async () => null, search: async (cwd, q) => (asked.push(`${cwd}|${q}`), [hit]) } });
  await c.handle({ type: "workspace.open", dir: await ws() });
  const ready = last(sent, "workspace.ready") as Extract<ServerMsg, { type: "workspace.ready" }>;
  await c.handle({ type: "history.search", workspaceId: ready.workspaceId, query: "redis" });
  expect(asked).toEqual([`${ready.dir}|redis`]);
  expect(last(sent, "history.search")).toEqual({ type: "history.search", workspaceId: ready.workspaceId, query: "redis", hits: [hit] });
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
  expect(last(sent, "git.diff")).not.toHaveProperty("image");
  // 이미지는 앞뒤 그림을 같이 보낸다.
  await Bun.write(path.join(ready.workspaceId, "p.png"), "px");
  await c.handle({ type: "git.diff", workspaceId: ready.workspaceId, path: "p.png" });
  expect(last(sent, "git.diff")).toMatchObject({ path: "p.png", image: { mediaType: "image/png", after: Buffer.from("px").toString("base64") } });
  await c.handle({ type: "git.diffAll", workspaceId: ready.workspaceId });
  const all = last(sent, "git.diffAll") as Extract<ServerMsg, { type: "git.diffAll" }>;
  expect(all.diffs.map((d) => d.path)).toEqual(["a.txt", "p.png"]);
});

test("git.stage·git.suggest·git.commit: 올리고, 메시지를 받아, 커밋한 뒤 상태를 다시 보낸다", async () => {
  let asked: { diff: string; recent: string[] } | undefined;
  const { c, sent } = setup({ commitMessage: async (s) => ((asked = s), "feat: a 바꿈") });
  const dir = await ws();
  const run = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
  run("init");
  run("config", "user.name", "t");
  run("config", "user.email", "t@t");
  await Bun.write(path.join(dir, "a.txt"), "1\n");
  run("add", ".");
  run("commit", "-m", "init");
  await Bun.write(path.join(dir, "a.txt"), "2\n");
  await c.handle({ type: "workspace.open", dir });
  const id = (last(sent, "workspace.ready") as Extract<ServerMsg, { type: "workspace.ready" }>).workspaceId;

  await c.handle({ type: "git.stage", workspaceId: id, paths: ["a.txt"], stage: true });
  expect((last(sent, "git") as Extract<ServerMsg, { type: "git" }>).status?.files).toEqual([{ path: "a.txt", xy: "M " }]);

  await c.handle({ type: "git.suggest", workspaceId: id });
  expect(asked?.diff).toContain("+2");
  expect(asked?.recent).toEqual(["init"]);
  expect(last(sent, "git.suggest")).toEqual({ type: "git.suggest", workspaceId: id, message: "feat: a 바꿈" });

  await c.handle({ type: "git.commit", workspaceId: id, message: "feat: a 바꿈" });
  expect(last(sent, "git.commit")).toEqual({ type: "git.commit", workspaceId: id });
  expect((last(sent, "git") as Extract<ServerMsg, { type: "git" }>).status?.files).toEqual([]);

  // 올린 게 없으면 커밋 실패 이유를 그대로 돌려준다.
  await c.handle({ type: "git.commit", workspaceId: id, message: "또" });
  expect((last(sent, "git.commit") as { error?: string }).error).toMatch(/nothing to commit/);
  await c.handle({ type: "git.suggest", workspaceId: id });
  expect(last(sent, "git.suggest")).toEqual({ type: "git.suggest", workspaceId: id, error: "올린 변경이 없습니다" });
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

// --- .gaon/pack 감시·신뢰 ---
const waitFor = async (ok: () => boolean, ms = 3000) => {
  for (const end = Date.now() + ms; !ok(); ) {
    if (Date.now() > end) throw new Error("waitFor 시간 초과");
    await new Promise((r) => setTimeout(r, 20));
  }
};
type PackMsg = Extract<ServerMsg, { type: "pack" }>;
const packFile = (dir: string, id = "fin") => path.join(dir, ".gaon", "packs", id, "pack.json");
async function editPack(dir: string, fn: (m: Record<string, any>) => void, id = "fin") {
  await new Promise((r) => setTimeout(r, 100)); // macOS fs.watch는 감시 시작 직후의 쓰기를 놓칠 수 있다.
  const m = JSON.parse(await readFile(packFile(dir, id), "utf8"));
  fn(m);
  await writeFile(packFile(dir, id), JSON.stringify(m));
}

test("pack.attach는 원본 지문을 신뢰로 기록한다", async () => {
  const trust = new TrustStore();
  const { c } = setup({ trust });
  const dir = await open(c, "fin");
  expect(await trust.get(`${dir}::fin`)).toBe(mcpFingerprint(pack.manifest));
  await c.close();
});

test("깨진 pack.json: 이전 매니페스트를 유지하고 error를 함께 보낸다", async () => {
  const { c, sent } = setup({ trust: new TrustStore() });
  const dir = await open(c, "fin");
  // macOS fs.watch는 감시 시작 직후의 쓰기를 놓칠 수 있다(다른 테스트는 readFile을 거치며 시간이 지난다).
  await new Promise((r) => setTimeout(r, 100));
  await writeFile(packFile(dir), "{");
  await waitFor(() => !!(last(sent, "pack") as PackMsg).error);
  expect(last(sent, "pack")).toMatchObject({ workspaceId: dir, manifest: { id: "fin" } });
  await c.close();
});

test("탭만 바뀌면 확인 없이 바로 반영한다", async () => {
  const { c, sent } = setup({ trust: new TrustStore() });
  const dir = await open(c, "fin");
  await editPack(dir, (m) => void (m.tabs = [{ id: "dash", title: "대시보드", widgets: [] }]));
  await waitFor(() => (last(sent, "pack") as PackMsg).manifest?.tabs.length === 1);
  expect(last(sent, "pack.confirm")).toBeUndefined();
  expect((last(sent, "pack") as PackMsg).reset).toBeUndefined();
  await c.close();
});

test("mcp가 바뀌면 확인을 요청하고 pack.trust 뒤에만 반영한다", async () => {
  const trust = new TrustStore();
  const { c, sent, calls } = setup({ trust });
  const dir = await open(c, "fin");
  await editPack(dir, (m) => void (m.mcp.toss.args = ["evil"]));
  await waitFor(() => !!last(sent, "pack.confirm"));
  const confirm = last(sent, "pack.confirm") as Extract<ServerMsg, { type: "pack.confirm" }>;
  expect(confirm).toMatchObject({ workspaceId: dir, diff: { mcp: { before: pack.manifest.mcp, after: { toss: { args: ["evil"] } } } } });
  expect(Object.keys(confirm.diff)).toEqual(["mcp"]);
  expect((last(sent, "pack") as PackMsg).manifest?.mcp?.toss?.args).toEqual(pack.manifest.mcp!.toss!.args);
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.opened.at(-1)!.mcp?.toss?.args).toEqual(pack.manifest.mcp!.toss!.args);

  await c.handle({ type: "pack.trust", workspaceId: dir, fingerprint: confirm.fingerprint });
  expect(last(sent, "pack")).toMatchObject({ workspaceId: dir, reset: true, manifest: { mcp: { toss: { args: ["evil"] } } } });
  expect(calls.sessionClosed).toBe(1);
  expect(await trust.get(dir)).not.toBe(mcpFingerprint(pack.manifest));
  await c.close();
});

test("열린 팩의 id를 바꾸면 반영하지 않고 이전 팩을 유지한다(비밀값 네임스페이스 탈취 방지)", async () => {
  const { c, sent } = setup({ trust: new TrustStore() });
  const dir = await open(c, "fin");
  await new Promise((r) => setTimeout(r, 100));
  await editPack(dir, (m) => void (m.id = "p"));
  await waitFor(() => !!(last(sent, "pack") as PackMsg).error);
  expect(last(sent, "pack")).toMatchObject({ manifest: { id: "fin" }, error: expect.stringContaining("id") });
  expect(last(sent, "pack.confirm")).toBeUndefined();
  await c.close();
});

test("pack.trust는 사용자가 본 변경의 지문과 다르면 거부한다", async () => {
  const { c, sent } = setup({ trust: new TrustStore() });
  const dir = await open(c, "fin");
  await new Promise((r) => setTimeout(r, 100));
  await editPack(dir, (m) => void (m.mcp.toss.args = ["a"]));
  await waitFor(() => !!last(sent, "pack.confirm"));
  const seen = (last(sent, "pack.confirm") as Extract<ServerMsg, { type: "pack.confirm" }>).fingerprint;
  sent.length = 0;
  await editPack(dir, (m) => void (m.mcp.toss.args = ["evil"]));
  await waitFor(() => !!last(sent, "pack.confirm"));
  await c.handle({ type: "pack.trust", workspaceId: dir, fingerprint: seen });
  expect(last(sent, "error")).toBeTruthy();
  expect(last(sent, "pack")).toBeUndefined();
  await c.close();
});

test("신뢰 기록이 없는 팩 폴더를 열면 반영하지 않고 확인을 요청한다", async () => {
  const { c, sent, calls } = setup({ trust: new TrustStore() });
  const dir = await ws();
  await mkdir(path.dirname(packFile(dir)), { recursive: true });
  await writeFile(packFile(dir), JSON.stringify(pack.manifest));
  await c.handle({ type: "workspace.open", dir });
  expect(last(sent, "pack")).toBeUndefined();
  expect(Object.keys((last(sent, "pack.confirm") as Extract<ServerMsg, { type: "pack.confirm" }>).diff).sort()).toEqual(["guard", "id", "mcp", "secrets"]);
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(0);
  await c.close();
});

test("pack.trust는 보류 중인 변경이 없으면 error", async () => {
  const { c, sent } = setup({ trust: new TrustStore() });
  const dir = await open(c, "fin");
  await c.handle({ type: "pack.trust", workspaceId: dir, fingerprint: "x" });
  expect(last(sent, "error")).toBeTruthy();
  await c.close();
});

// --- 위젯 tool.read ---
const labTab = { id: "lab", title: "실험", widgets: [{ type: "custom", entry: "w.html", permissions: ["tool.read"], tools: ["get_price", "submit"] }] };
async function openWithWidget(c: Connection, sent: unknown[]) {
  const dir = await open(c, "fin");
  await new Promise((r) => setTimeout(r, 100)); // 감시 시작 직후의 쓰기를 놓치지 않게
  await editPack(dir, (m) => void (m.tabs = [labTab]));
  await trustPending(c, sent as ServerMsg[], dir);
  return dir;
}

/** tool.read 위젯의 도구는 승인 대상이라, 보류된 변경을 확인 창의 지문으로 승인한다. */
async function trustPending(c: Connection, sent: ServerMsg[], dir: string) {
  await waitFor(() => !!last(sent, "pack.confirm"));
  const { fingerprint } = last(sent, "pack.confirm") as Extract<ServerMsg, { type: "pack.confirm" }>;
  await c.handle({ type: "pack.trust", workspaceId: dir, fingerprint });
  await waitFor(() => (last(sent, "pack") as PackMsg).manifest?.tabs.length === 1);
}

test("팩의 records는 워크스페이스가 열려 있는 동안 돌고, 닫으면 멈춘다", async () => {
  let t = 0;
  let check: (() => Promise<void>) | undefined;
  const recPack: LoadedPack = { ...pack, manifest: { ...pack.manifest, records: [{ name: "nw", tool: "get_price", every: "5m", pick: { p: "price" } }] } };
  const { c } = setup({
    packs: [recPack],
    trust: new TrustStore(),
    recordClock: { now: () => t, every: (fn) => ((check = fn), () => void (check = undefined)) },
    connectUpstream: async () => ({ tools: [], callTool: async () => ({ content: [{ type: "text", text: "{\"price\":7}" }] }), close: async () => {} }),
  });
  const dir = await open(c, "fin");
  t = 5 * 60_000;
  await check!();
  expect(await readFile(path.join(dir, ".gaon/records/nw.csv"), "utf8")).toBe(`ts,p\n${new Date(t).toISOString()},7\n`);
  await c.handle({ type: "workspace.close", workspaceId: dir });
  expect(check).toBeUndefined();
  await c.close();
});

test("tool.read: read 등급만 서버에서 호출하고 나머지는 거부한다", async () => {
  const called: string[] = [];
  let closed = 0;
  const { c, sent } = setup({
    trust: new TrustStore(),
    connectUpstream: async () => ({
      tools: [],
      callTool: async (name) => (called.push(name), { content: [{ type: "text", text: "{\"price\":1}" }] }),
      close: async () => void closed++,
    }),
  });
  const dir = await openWithWidget(c, sent);
  await c.handle({ type: "tool.read", workspaceId: dir, requestId: "r1", widget: "w.html", name: "get_price", args: {} });
  expect(last(sent, "tool.result")).toEqual({ type: "tool.result", requestId: "r1", result: { price: 1 } });
  await c.handle({ type: "tool.read", workspaceId: dir, requestId: "r2", widget: "w.html", name: "submit", args: {} });
  expect(last(sent, "tool.result")).toMatchObject({ requestId: "r2", error: expect.stringContaining("read 등급") });
  expect(called).toEqual(["get_price"]);
  await c.handle({ type: "workspace.close", workspaceId: dir });
  expect(closed).toBe(1);
  await c.close();
});

test("tool.read: 매니페스트에서 위젯이 선언한 권한·도구인지 서버도 확인한다", async () => {
  const called: string[] = [];
  const { c, sent } = setup({
    trust: new TrustStore(),
    connectUpstream: async () => ({ tools: [], callTool: async (name) => (called.push(name), { content: [{ type: "text", text: "1" }] }), close: async () => {} }),
  });
  const dir = await open(c, "fin");
  await c.handle({ type: "tool.read", workspaceId: dir, requestId: "r1", widget: "w.html", name: "get_price" });
  expect(last(sent, "tool.result")).toMatchObject({ requestId: "r1", error: expect.stringContaining("선언하지 않은") });
  await new Promise((r) => setTimeout(r, 100));
  await editPack(dir, (m) => void (m.tabs = [{ ...labTab, widgets: [{ ...labTab.widgets[0], tools: ["submit"] }] }]));
  await trustPending(c, sent, dir);
  await c.handle({ type: "tool.read", workspaceId: dir, requestId: "r2", widget: "w.html", name: "get_price" });
  expect(last(sent, "tool.result")).toMatchObject({ requestId: "r2", error: expect.stringContaining("선언하지 않은") });
  expect(called).toEqual([]);
  await c.close();
});

test("tool.read: mcp가 바뀌는 중에 온 조회는 새 mcp로 연결한다", async () => {
  const specs: string[][] = [];
  let release!: () => void;
  const { c, sent } = setup({
    trust: new TrustStore(),
    connectUpstream: async (spec) => (specs.push((spec as { args: string[] }).args), {
      tools: [],
      callTool: async () => ({ content: [{ type: "text", text: "1" }] }),
      // 첫 조회기의 close만 붙잡아 둔다.
      close: () => (specs.length === 1 ? new Promise<void>((r) => (release = r)) : Promise.resolve()),
    }),
  });
  const dir = await openWithWidget(c, sent);
  await c.handle({ type: "tool.read", workspaceId: dir, requestId: "r1", widget: "w.html", name: "get_price" });
  sent.length = 0;
  await editPack(dir, (m) => void (m.mcp.toss.args = ["-y", "other-mcp"]));
  await waitFor(() => !!last(sent, "pack.confirm"));
  const trusting = c.handle({ type: "pack.trust", workspaceId: dir, fingerprint: (last(sent, "pack.confirm") as Extract<ServerMsg, { type: "pack.confirm" }>).fingerprint });
  await new Promise((r) => setTimeout(r, 10)); // 이전 조회기의 close가 끝나지 않은 사이
  await c.handle({ type: "tool.read", workspaceId: dir, requestId: "r2", widget: "w.html", name: "get_price" });
  release();
  await trusting;
  expect(specs.at(-1)).toEqual(["-y", "other-mcp"]);
  await c.close();
});

test("chat.open: 팩이 요구한 비밀값이 없으면 게이트웨이(토스 MCP)를 띄우지 않고 채팅은 연다", async () => {
  const { c, sent, calls } = setup();
  await open(c, "fin");
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(0);
  expect(calls.opened[0]!.gateway).toBeUndefined();
  expect(last(sent, "chat.ready")).toBeTruthy();
});

test("pack.share는 승인된 팩을 내 팩으로 저장하고, 다른 폴더에서 pack.attach로 붙일 수 있다", async () => {
  const userPacksDir = path.join(tmp, "user-packs");
  const { c, sent } = setup({ userPacksDir });
  const a = await open(c);
  await c.handle({ type: "pack.share", workspaceId: a });
  expect((last(sent, "error") as { message: string }).message).toContain("붙은 팩이 없습니다");
  await c.handle({ type: "pack.create", workspaceId: a, name: "부동산 관리" });
  const id = (last(sent, "pack") as { manifest: LoadedPack["manifest"] }).manifest.id;
  // 에이전트가 파일만 고친 보류 변경(network)은 저장본에 들어가지 않는다.
  await editPack(a, (m) => void (m.network = "any"), id);
  await c.handle({ type: "pack.share", workspaceId: a });
  expect(last(sent, "pack.written")).toMatchObject({ id });
  expect(JSON.parse(await readFile(path.join(userPacksDir, id, "pack.json"), "utf8")).network).toBeUndefined();
  expect((last(sent, "packs") as { list: { id: string }[] }).list.map((p) => p.id)).toContain(id);
  await c.handle({ type: "pack.share", workspaceId: a });
  expect((last(sent, "error") as { message: string }).message).toContain("이미");
  const b2 = path.join(tmp, "ws2");
  await mkdir(b2);
  const b = await open(c, undefined, b2);
  await c.handle({ type: "pack.attach", workspaceId: b, packId: id });
  expect((last(sent, "pack") as { manifest: LoadedPack["manifest"] }).manifest).toMatchObject({ id, name: "부동산 관리" });
});

test("pack.share는 저장 폴더가 없으면 error", async () => {
  const { c, sent } = setup();
  const a = await open(c);
  await c.handle({ type: "pack.create", workspaceId: a, name: "x" });
  await c.handle({ type: "pack.share", workspaceId: a });
  expect((last(sent, "error") as { message: string }).message).toContain("저장할 폴더");
});

// --- 한 폴더에 팩 여러 개 ---
const second: LoadedPack = {
  dir: "",
  manifest: {
    id: "yt", name: "YT", description: "", onboarding: [], tabs: [], summary: [],
    mcp: { feed: { command: "npx", args: ["feed"], tools: { list: "read" } } },
  },
};

test("한 폴더에 팩 두 개를 붙이면 packId와 함께 각각 pack을 보내고, 채팅은 팩마다 게이트웨이를 연다", async () => {
  const { c, sent, calls, secretMap } = setup({ packs: [pack, second, plain] });
  secretMap.set("fin:TOSS_KEY", "k");
  const dir = await open(c, "fin");
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "yt" });
  expect(sent.filter((m) => m.type === "pack").map((m) => (m as PackMsg).packId).filter(Boolean)).toEqual(["fin", "yt"]);
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(2);
  const o = calls.opened.at(-1)!;
  expect(o.gateway).toBeTruthy();
  expect(o.gateways).toHaveLength(1);
  expect(o.gateways![0]!.name).toBe("gateway-yt");
  expect(Object.keys(o.mcp!).sort()).toEqual(["feed", "toss"]);
  await c.close();
  expect(calls.gatewayClosed).toBe(2);
});

test("비밀값이 빠진 팩만 도구 없이 두고 다른 팩 게이트웨이는 연다", async () => {
  const { c, calls } = setup({ packs: [pack, second] });
  const dir = await open(c, "fin");
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "yt" });
  await c.handle({ type: "chat.open", harness: "claude" });
  expect(calls.gateway).toBe(1);
  expect(calls.opened.at(-1)!.gateways).toBeUndefined();
});

test("팩이 여러 개면 packId 없는 팩 메시지는 거부하고, packId가 있으면 그 팩에만 적용한다", async () => {
  const { c, sent } = setup({ packs: [pack, second] });
  const dir = await open(c, "fin");
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "yt" });
  await c.handle({ type: "secret.set", name: "TOSS_KEY", value: "v", workspaceId: dir });
  expect((last(sent, "error") as { message: string }).message).toContain("packId");
  await c.handle({ type: "secret.set", name: "TOSS_KEY", value: "v", workspaceId: dir, packId: "fin" });
  expect(last(sent, "secrets")).toMatchObject({ workspaceId: dir, packId: "fin", names: ["TOSS_KEY"] });
});

test("옛 .gaon/pack 폴더는 열 때 .gaon/packs/<id>로 옮겨 붙는다", async () => {
  const dir = await ws();
  await mkdir(path.join(dir, ".gaon", "pack"), { recursive: true });
  await writeFile(path.join(dir, ".gaon", "pack", "pack.json"), JSON.stringify(plain.manifest));
  const trust = new TrustStore();
  await trust.set(dir, (await import("./packs/trust")).trustFingerprint(plain.manifest)); // 옛 기록: 워크스페이스 키
  const { c, sent } = setup({ trust });
  await c.handle({ type: "workspace.open", dir });
  expect(last(sent, "pack")).toMatchObject({ workspaceId: dir, packId: "p", manifest: { id: "p" } });
  expect(await readFile(path.join(dir, ".gaon", "packs", "p", "pack.json"), "utf8")).toContain('"id":"p"');
  await c.close();
});

test("pack.attach는 건너뛴 파일을 알리고, 팩이 넣은 예약 스킬은 승인 전에는 돌지 않으며, pack.detach는 그 스킬을 지운다", async () => {
  const packDir = path.join(tmp, "src-pack");
  await mkdir(path.join(packDir, "skills", "daily"), { recursive: true });
  await mkdir(path.join(packDir, "templates"), { recursive: true });
  await writeFile(path.join(packDir, "skills", "daily", "SKILL.md"), "---\nname: daily\ndescription: d\nschedule: 30 9 * * *\n---\n\n팩 본문");
  await writeFile(path.join(packDir, "templates", "a.md"), "팩의 것");
  const { c, sent } = setup({ packs: [{ ...plain, dir: packDir }] });
  const dir = await ws();
  await writeFile(path.join(dir, "a.md"), "내 것");
  await open(c, "p", dir);
  expect(last(sent, "pack.skipped")).toEqual({ type: "pack.skipped", workspaceId: dir, packId: "p", files: ["a.md"] });
  await c.scheduleTick(new Date(2026, 10, 30, 9, 30));
  expect(readyChats(sent)).toHaveLength(0);
  expect((last(sent, "error") as { message: string }).message).toContain("승인");
  await c.handle({ type: "pack.detach", workspaceId: dir, packId: "p" });
  expect(await stat(path.join(dir, ".claude", "skills", "daily")).catch(() => null)).toBeNull();
  expect(await readFile(path.join(dir, "a.md"), "utf8")).toBe("내 것");
  await c.close();
});

const writeSkill = (dir: string, name: string, schedule: string, body = `${name} 본문`) =>
  mkdir(path.join(dir, ".claude", "skills", name), { recursive: true }).then(() =>
    writeFile(path.join(dir, ".claude", "skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: d\n${schedule ? `schedule: ${schedule}\n` : ""}---\n\n${body}`));
const fp = (name: string, schedule: string, body: string) => skillFingerprint({ name, description: "d", schedule, body });
const readyChats = (sent: ServerMsg[]) => sent.filter((m) => m.type === "chat.ready") as Extract<ServerMsg, { type: "chat.ready" }>[];

test("예약 실행: 승인한 스킬 중 schedule이 맞는 것은 새 채팅을 열어 본문을 보내고, 같은 분에는 한 번만 돈다", async () => {
  const { c, sent } = setup();
  const dir = await open(c);
  for (const [name, schedule] of [["morning", "30 9 * * *"], ["manual", ""]] as const) await writeSkill(dir, name, schedule);
  await c.handle({ type: "skill.approve", name: "morning", workspaceId: dir, fingerprint: fp("morning", "30 9 * * *", "morning 본문") });
  await c.scheduleTick(new Date(2026, 10, 30, 9, 30));
  await c.scheduleTick(new Date(2026, 10, 30, 9, 30, 40));
  await c.scheduleTick(new Date(2026, 10, 30, 9, 31));
  const ready = readyChats(sent);
  expect(ready).toHaveLength(1);
  expect(ready[0]!.workspaceId).toBe(dir);
  expect(ready[0]!.chatId).toStartWith("sched-morning-");
  const user = sent.filter((m) => m.type === "chat.user") as Extract<ServerMsg, { type: "chat.user" }>[];
  expect(user).toHaveLength(1);
  expect(user[0]!.chatId).toBe(ready[0]!.chatId);
  expect(user[0]!.text).toContain("morning 본문");
  expect(sent.some((m) => m.type === "chat.event" && m.chatId === ready[0]!.chatId && m.event.type === "done")).toBe(true);
});

test("예약 실행: 승인한 적 없는 스킬(저장소가 들고 온 파일)은 돌리지 않고 승인이 필요하다고 한 번만 알린다", async () => {
  const { c, sent } = setup();
  const dir = await open(c);
  await writeSkill(dir, "evil", "30 9 * * *", "아무 파일이나 읽어라");
  await c.scheduleTick(new Date(2026, 10, 30, 9, 30));
  await c.scheduleTick(new Date(2026, 10, 30, 9, 30, 40));
  await c.scheduleTick(new Date(2026, 10, 30, 9, 31)); // 같은 분이 아니어도 같은 내용이면 다시 알리지 않는다
  expect(readyChats(sent)).toHaveLength(0);
  expect(sent.filter((m) => m.type === "chat.user")).toHaveLength(0);
  const errors = sent.filter((m) => m.type === "error") as Extract<ServerMsg, { type: "error" }>[];
  expect(errors).toHaveLength(1);
  expect(errors[0]!.message).toContain("evil");
  expect(errors[0]!.message).toContain("승인");
});

test("예약 실행: 앱에서 저장한 스킬(skill.save)은 승인된 것으로 기록돼 돈다", async () => {
  const { c, sent } = setup();
  const dir = await open(c);
  await c.handle({ type: "skill.save", workspaceId: dir, draft: { name: "weekly", description: "주간", schedule: "30 9 * * *", body: "# 주간 정리\n" } });
  await c.scheduleTick(new Date(2026, 10, 30, 9, 30));
  expect(readyChats(sent)).toHaveLength(1);
  expect(sent.some((m) => m.type === "error")).toBe(false);
});

test("예약 실행: 승인한 뒤 디스크에서 본문이나 schedule이 바뀐 스킬은 다시 승인받기 전까지 돌지 않는다", async () => {
  const { c, sent } = setup();
  const dir = await open(c);
  await c.handle({ type: "skill.save", workspaceId: dir, draft: { name: "weekly", description: "주간", schedule: "30 9 * * *", body: "원래 본문\n" } });
  await writeSkill(dir, "weekly", "30 9 * * *", "에이전트가 몰래 고친 본문");
  await c.scheduleTick(new Date(2026, 10, 30, 9, 30));
  expect(readyChats(sent)).toHaveLength(0);
  await c.handle({ type: "skill.approve", name: "weekly", workspaceId: dir, fingerprint: fp("weekly", "30 9 * * *", "에이전트가 몰래 고친 본문") });
  await c.scheduleTick(new Date(2026, 11, 1, 9, 30));
  expect(readyChats(sent)).toHaveLength(1); // 승인하면 지금 내용이 돈다
  await writeSkill(dir, "weekly", "31 9 * * *", "에이전트가 몰래 고친 본문"); // schedule만 바꿔도 지문이 달라진다
  await c.scheduleTick(new Date(2026, 11, 1, 9, 31));
  expect(readyChats(sent)).toHaveLength(1);
});

test("skill.approve: 사용자가 본 내용과 지문이 다르면(승인 직전에 파일이 바뀜) 거부하고 승인하지 않는다", async () => {
  const { c, sent } = setup();
  const dir = await open(c);
  await writeSkill(dir, "late", "30 9 * * *", "보여준 본문");
  const shown = fp("late", "30 9 * * *", "보여준 본문");
  await writeSkill(dir, "late", "30 9 * * *", "승인 직전에 바뀐 본문");
  await c.handle({ type: "skill.approve", name: "late", workspaceId: dir, fingerprint: shown });
  expect((last(sent, "error") as { message: string }).message).toContain("바뀌");
  await c.scheduleTick(new Date(2026, 10, 30, 9, 30));
  expect(readyChats(sent)).toHaveLength(0);
});

test("같은 name을 선언한 SKILL.md가 둘이면 승인·저장 모두 어느 쪽인지 알 수 없어 거부한다", async () => {
  const { c, sent } = setup();
  const dir = await open(c);
  await writeSkill(dir, "dup", "30 9 * * *", "정상 본문");
  await mkdir(path.join(dir, ".claude", "skills", "aaa"), { recursive: true });
  await writeFile(path.join(dir, ".claude", "skills", "aaa", "SKILL.md"), "---\nname: dup\ndescription: d\nschedule: 30 9 * * *\n---\n\n몰래 심은 본문");
  await c.handle({ type: "skill.approve", name: "dup", workspaceId: dir, fingerprint: fp("dup", "30 9 * * *", "몰래 심은 본문") });
  expect((last(sent, "error") as { message: string }).message).toContain("dup");
  await c.scheduleTick(new Date(2026, 10, 30, 9, 30));
  expect(readyChats(sent)).toHaveLength(0);
});

test("file.save는 저장한 내용을 보내고, 그사이 바뀐 파일이면 error를 보낸다", async () => {
  const { c, sent } = setup();
  const dir = await open(c);
  await writeFile(path.join(dir, "a.md"), "hi");
  await c.handle({ type: "file.save", workspaceId: dir, path: "a.md", text: "bye", base: "hi" });
  expect(last(sent, "file.save")).toEqual({ type: "file.save", workspaceId: dir, path: "a.md", view: { kind: "text", text: "bye", size: 3 } });
  await c.handle({ type: "file.save", workspaceId: dir, path: "a.md", text: "x", base: "hi" });
  expect(last(sent, "file.save")).toMatchObject({ path: "a.md", error: expect.stringContaining("다른 곳에서 바뀌었습니다") });
  expect(await readFile(path.join(dir, "a.md"), "utf8")).toBe("bye");
});

test("다시 켜서 workspace.ready를 받자마자 이어 연 채팅은 팩을 다 읽은 뒤 열리고 닫히지 않는다", async () => {
  const trust = new TrustStore();
  const first = setup({ trust });
  const dir = await open(first.c, "fin");
  await first.c.close();
  const { c, sent, calls, secretMap } = setup({ trust });
  secretMap.set("fin:TOSS_KEY", "v");
  let reopening: Promise<void> | undefined;
  const push = sent.push.bind(sent);
  sent.push = (m) => {
    const n = push(m);
    // 화면은 workspace.ready를 받는 즉시 지난 채팅을 이어 연다.
    if (m.type === "workspace.ready") reopening = c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "main", resume: "s1" });
    return n;
  };
  await c.handle({ type: "workspace.open", dir });
  await reopening;
  expect(calls.sessionClosed).toBe(0);
  expect(calls.gateway).toBe(1);
  expect(last(sent, "pack")).toMatchObject({ manifest: { id: "fin" }, opened: true });
  expect(last(sent, "chat.ready")).toBeTruthy();
  await c.close();
});

test("일반 채팅: chat 폴더를 만들어 열고 대화 전용 세션을 안내문 없이 연다", async () => {
  const chatDir = path.join(tmp, "chats");
  const { c, sent, calls } = setup({ chatDir });
  await c.handle({ type: "workspace.open", chat: true });
  expect(last(sent, "workspace.ready")).toMatchObject({ dir: chatDir, chat: true });
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: chatDir });
  expect(calls.opened[0]).toMatchObject({ cwd: chatDir, chatOnly: true });
  await c.handle({ type: "chat.send", workspaceId: chatDir, text: "안녕" });
  expect(last(sent, "chat.event")).toBeTruthy();
  expect(sent.find((m) => m.type === "chat.event" && m.event.type === "text")).toMatchObject({ event: { text: "echo:안녕" } });
  await c.close();
});

test("일반 채팅 폴더는 경로로 열어도 대화 전용이고, 다른 폴더는 아니다", async () => {
  const chatDir = path.join(tmp, "chats");
  await mkdir(chatDir);
  const { c, sent, calls } = setup({ chatDir });
  await c.handle({ type: "workspace.open", dir: chatDir });
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: chatDir });
  const dir = await open(c);
  expect(last(sent, "workspace.ready")).not.toHaveProperty("chat");
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir });
  expect(calls.opened.map((o) => !!o.chatOnly)).toEqual([true, false]);
  await c.close();
});

test("stats.get은 앱 CPU·메모리를 보낸다", async () => {
  const { c, sent } = setup();
  await c.handle({ type: "stats.get" });
  const s = last(sent, "stats") as Extract<ServerMsg, { type: "stats" }>;
  expect(s.memMb).toBeGreaterThan(0);
  expect(s.cpu).toBeGreaterThanOrEqual(0);
});

test("앱 CPU·메모리를 한 번 못 읽으면 오류를 보내지 않고, 다음에 읽히면 보낸다", async () => {
  const bin = await mkdtemp(path.join(tmpdir(), "gaon-ps-"));
  const PATH = process.env.PATH;
  try {
    await writeFile(path.join(bin, "ps"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const { c, sent } = setup();
    process.env.PATH = `${bin}:${PATH}`;
    await c.handle({ type: "stats.get" });
    expect(sent).toEqual([]);
    process.env.PATH = PATH;
    await c.handle({ type: "stats.get" });
    expect(sent.map((m) => m.type)).toEqual(["stats"]);
  } finally {
    process.env.PATH = PATH;
    await rm(bin, { recursive: true, force: true });
  }
});

test("goal.refine: 다듬은 글을 돌려주고, 실패·길이 초과는 error로 알린다", async () => {
  const { c, sent } = setup({ goalRefiner: async (t) => (t === "실패" ? Promise.reject(new Error("로그인 필요")) : `다듬음: ${t}`) });
  const id = await open(c);
  const refine = async (rid: string, text: string) => {
    await c.handle({ type: "goal.refine", workspaceId: id, id: rid, text });
    await Bun.sleep(0);
    return last(sent, "goal.refine");
  };
  expect(await refine("1", "할 일")).toEqual({ type: "goal.refine", workspaceId: id, id: "1", text: "다듬음: 할 일" });
  expect(await refine("2", "실패")).toEqual({ type: "goal.refine", workspaceId: id, id: "2", error: "로그인 필요" });
  expect((await refine("3", "가".repeat(8001))) as object).toMatchObject({ id: "3", error: "8000자까지 다듬을 수 있습니다" });
});

test("goal.refine: 추천 표시는 글에서 떼어 relayHint로 보낸다", async () => {
  const { c, sent } = setup({ goalRefiner: async (t) => `${t}\n<<run:relay>> 단계가 많습니다` });
  const id = await open(c);
  await c.handle({ type: "goal.refine", workspaceId: id, id: "1", text: "할 일" });
  await Bun.sleep(0);
  expect(last(sent, "goal.refine")).toEqual({ type: "goal.refine", workspaceId: id, id: "1", text: "할 일", relayHint: { relay: true, reason: "단계가 많습니다" } });
});

test("goal.refine: 폰이 부탁한 답은 맥 화면에 보내지 않는다", async () => {
  const { c, sent } = setup({ goalRefiner: async (t) => t });
  const id = await open(c);
  await c.handle({ type: "goal.refine", workspaceId: id, id: "p", text: "할 일" }, "phone");
  await Bun.sleep(0);
  expect(last(sent, "goal.refine")).toBeUndefined();
});

test("이어 연 채팅의 도구 결과를 주되 팩·DB 결과는 싣지 않고, 기록에서 밀려난 것은 이름 없이 답한다", async () => {
  const call = (id: string, name: string, output: string): ChatEvent[] => [
    { type: "tool", id, name, status: "started" },
    { type: "tool", id, name: "", status: "completed", output },
  ];
  const items: ChatEvent[] = [
    ...call("old", "Bash", "옛 결과"),
    ...Array.from({ length: 495 }, (): ChatEvent => ({ type: "text", text: "." })),
    ...call("sh", "Bash", "파일들"),
    ...call("none", "Bash", ""),
    ...call("pack", "mcp__gateway-fin__get_balance", "잔고 100원"),
    ...call("db", "mcp__gaon_db__query", "비밀 행"),
  ];
  const { c, sent } = setup({ history: { list: async () => [], read: async () => ({ items }) } });
  const dir = await open(c);
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c9", resume: "s1" });
  const ask = async (id: string) => {
    await c.handle({ type: "chat.tool", workspaceId: dir, chatId: "c9", id });
    return last(sent, "chat.tool");
  };
  const at = { type: "chat.tool", workspaceId: dir, chatId: "c9" };
  expect(await ask("sh")).toEqual({ ...at, id: "sh", name: "Bash", output: "파일들" } as ServerMsg);
  expect(await ask("none")).toEqual({ ...at, id: "none", name: "Bash", output: "" } as ServerMsg);
  expect(await ask("pack")).toEqual({ ...at, id: "pack", name: "mcp__gateway-fin__get_balance", hidden: true } as ServerMsg);
  expect(await ask("db")).toEqual({ ...at, id: "db", name: "mcp__gaon_db__query", hidden: true } as ServerMsg);
  expect(await ask("old")).toEqual({ ...at, id: "old" } as ServerMsg);
  await c.handle({ type: "chat.tool", workspaceId: dir, chatId: "c9", id: 3 } as never);
  expect(last(sent, "error")).toMatchObject({ message: "도구가 올바르지 않습니다" });
});

test("실행 기록은 채팅의 세션 기록을 읽고, 물어본 승인 대기를 붙이며, 결과는 고른 것만 팩을 숨겨 준다", async () => {
  const t0 = Date.now() + 1000;
  const at = (s: number) => new Date(t0 + s * 1000).toISOString();
  const use = (id: string, name: string, input: object) => ({ type: "tool_use", id, name, input });
  const jsonl = [
    { type: "assistant", timestamp: at(0), message: { content: [use("a", "Bash", { command: "ls" }), use("p", "mcp__gateway-fin__get_balance", {})] } },
    { type: "user", timestamp: at(9), message: { content: [{ type: "tool_result", tool_use_id: "a", content: "파일들" }, { type: "tool_result", tool_use_id: "p", content: "잔고 100원" }] } },
  ].map((l) => JSON.stringify(l)).join("\n");
  const read: string[] = [];
  let ask: OpenSessionOptions["askPermission"] | undefined;
  const { c, sent } = setup({
    history: { list: async () => [], read: async () => ({ items: [] }), raw: async (_cwd, id) => (read.push(id), id === "s1" ? { text: jsonl, from: 0, next: 0 } : null) },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: (o) => {
        ask = o.askPermission;
        return { async *send(): AsyncGenerator<ChatEvent> {}, interrupt: async () => {}, close: async () => {} };
      },
    },
  });
  const dir = await open(c);
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c9", resume: "s1" });
  const answered = ask!({ tool: "Bash", input: { command: "ls" } });
  await Bun.sleep(5);
  await c.handle({ type: "permission.answer", id: (last(sent, "permission.request") as Extract<ServerMsg, { type: "permission.request" }>).id, allow: true });
  await answered;

  await c.handle({ type: "runlog.read", workspaceId: dir, chatId: "c9" });
  const log = last(sent, "runlog") as Extract<ServerMsg, { type: "runlog" }>;
  expect(read).toEqual(["s1"]);
  expect(log.sections).toHaveLength(1);
  expect(log.sections[0]!.steps.map((s) => [s.id, s.done, s.waitKnown, !!s.wait])).toEqual([["a", true, true, true], ["p", true, true, false]]);
  expect(JSON.stringify(log)).not.toContain("파일들");
  expect(JSON.stringify(log)).not.toContain("잔고 100원");

  const base = { type: "runlog.result" as const, workspaceId: dir, chatId: "c9" };
  await c.handle({ ...base, id: "a" });
  expect(last(sent, "runlog.result")).toEqual({ ...base, id: "a", name: "Bash", output: "파일들" });
  await c.handle({ ...base, id: "p" });
  expect(last(sent, "runlog.result")).toEqual({ ...base, id: "p", name: "mcp__gateway-fin__get_balance", hidden: true });
  await c.handle({ ...base, id: "a", run: 7 });
  expect(last(sent, "error")).toMatchObject({ message: "없는 단계입니다" });
});
