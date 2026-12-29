// 말로 만든 도구 하나(.gaon/drafts/<채팅>/)를 팩에 넣는 흐름. 가짜 하네스가 응답 중에 파일을 쓴다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoadedPack, PackManifest } from "../shared/pack";
import type { ChatEvent, ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import { loadPack } from "./packs/loader";
import { TrustStore } from "./packs/trust";

let tmp: string;
const open: Connection[] = [];
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "tools-"));
});
afterEach(async () => {
  for (const c of open.splice(0)) await c.close();
  await rm(tmp, { recursive: true, force: true });
});

type Turn = (cwd: string) => Promise<ChatEvent | void>;

function setup(over: Partial<ConnectionDeps> = {}) {
  const sent: ServerMsg[] = [];
  const state = { turn: undefined as Turn | undefined, texts: [] as string[], closed: 0 };
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: (o) => ({
        async *send(text: string): AsyncGenerator<ChatEvent> {
          state.texts.push(text);
          const last = await state.turn?.(o.cwd);
          yield last ?? { type: "done" };
        },
        interrupt: async () => {},
        close: async () => void state.closed++,
      }),
    },
    startGateway: async () => ({ url: "http://127.0.0.1:1/mcp", headers: {}, allowedTools: [], commitExec: async () => ({}), read: async () => ({}), close: async () => {} }),
    trust: new TrustStore(),
    ...over,
  };
  const c = new Connection((m) => sent.push(m), deps);
  open.push(c);
  return { c, sent, state };
}

const put = async (root: string, rel: string, text: string) => {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), text);
};
const exists = async (p: string) => !!(await stat(p).catch(() => null));
const last = <T extends ServerMsg["type"]>(sent: ServerMsg[], type: T) => sent.filter((m) => m.type === type).at(-1) as Extract<ServerMsg, { type: T }> | undefined;
const skill = (name: string) => `---\nname: ${name}\ndescription: d\n---\n\n${name} 본문\n`;
const calc = (id = "calc") => ({ id, title: "계산기", widgets: [{ type: "custom", entry: "widgets/calc.html", permissions: [] }] });

/** 에이전트가 도구 하나를 초안 폴더에 쓰는 턴. */
const draft = (tool: object, files: Record<string, string> = {}, chatId = "main"): Turn => async (cwd) => {
  const dir = path.join(cwd, ".gaon", "drafts", chatId);
  for (const [rel, text] of Object.entries(files)) await put(dir, rel, text);
  await put(dir, "tool.json", JSON.stringify(tool));
};
const calcTurn = draft({ title: "16진수 계산기", tabs: [calc()] }, { "widgets/calc.html": "<p>calc</p>" });

async function project(c: Connection, name = "parser") {
  const dir = path.join(tmp, name);
  await mkdir(dir, { recursive: true });
  await c.handle({ type: "workspace.open", dir });
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir });
  return dir;
}
const say = (c: Connection, dir: string, chatId?: string) => c.handle({ type: "chat.send", text: "만들어 줘", workspaceId: dir, ...(chatId ? { chatId } : {}) });
const packIds = async (dir: string) => (await readdir(path.join(dir, ".gaon", "packs")).catch(() => [])).sort();
const manifest = async (dir: string, id: string) => JSON.parse(await readFile(path.join(dir, ".gaon", "packs", id, "pack.json"), "utf8")) as PackManifest;
/** 새 팩 확인 창을 승인한다. */
async function approve(c: Connection, sent: ServerMsg[], dir: string) {
  const confirm = last(sent, "pack.confirm")!;
  await c.handle({ type: "pack.trust", workspaceId: dir, packId: confirm.packId, fingerprint: confirm.fingerprint });
}
/** 도구 하나를 만들고 승인까지 한 프로젝트. */
async function withCalc(t: ReturnType<typeof setup>) {
  const dir = await project(t.c);
  t.state.turn = calcTurn;
  await say(t.c, dir);
  await approve(t.c, t.sent, dir);
  const [id] = await packIds(dir);
  return { dir, id: id! };
}

test("팩 없는 프로젝트: '<폴더 이름> 도구' 팩을 만들되, 승인하기 전에는 반영하지 않고 스킬도 설치하지 않는다", async () => {
  const { c, sent, state } = setup();
  const dir = await project(c);
  state.turn = draft({ title: "계산", tabs: [calc()] }, { "widgets/calc.html": "<p>c</p>", "skills/hex/SKILL.md": skill("hex") });
  await say(c, dir);
  expect(last(sent, "error")).toBeUndefined();
  const [id] = await packIds(dir);
  expect(id).toStartWith("my-");
  expect((await manifest(dir, id!)).name).toBe("parser 도구");
  expect(last(sent, "pack.confirm")).toMatchObject({ packId: id, fresh: "parser 도구" });
  expect(sent.some((m) => m.type === "pack" && m.packId === id)).toBe(false);
  expect(await exists(path.join(dir, ".claude/skills/hex"))).toBe(false);
  expect(last(sent, "tool.added")).toMatchObject({ workspaceId: dir, packId: id, tabId: "calc" });
  expect(await exists(path.join(dir, ".gaon/drafts/main"))).toBe(false);
  await approve(c, sent, dir);
  expect(last(sent, "pack")).toMatchObject({ packId: id, keepChats: true, manifest: { tabs: [{ id: "calc" }] } });
  expect(await readFile(path.join(dir, ".claude/skills/hex/SKILL.md"), "utf8")).toBe(skill("hex"));
  // 열린 세션은 새 스킬을 모르므로 알린다.
  expect(last(sent, "tool.added")).toMatchObject({ skills: ["hex"] });
});

test("첫 메시지에 도구 만드는 방법을 붙인다(일반 채팅 폴더는 제외)", async () => {
  const chats = path.join(tmp, "chats");
  const { c, state } = setup({ chatDir: chats });
  const dir = await project(c);
  await say(c, dir);
  expect(state.texts[0]).toContain(`${path.join(dir, ".gaon", "drafts", "main")}`);
  expect(state.texts[0]).toContain("tool.json");
  await c.handle({ type: "workspace.open", chat: true });
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: chats });
  await say(c, chats);
  expect(state.texts.at(-1)).not.toContain("tool.json");
});

test("my- 팩이 하나면 거기에 더하고, 있던 도구·파일·스킬은 덮어쓰지 않는다. 채팅은 닫지 않는다", async () => {
  const t = setup();
  const { c, sent, state } = t;
  const { dir, id } = await withCalc(t);
  await put(dir, ".claude/skills/hex/SKILL.md", "내 스킬");
  const closed = state.closed;
  state.turn = draft(
    { title: "또", tabs: [calc(), { id: "doc", title: "문서", widgets: [{ type: "markdown", source: "docs/a.md" }] }] },
    { "widgets/calc.html": "<p>두 번째 {{pack}}/docs/a.md</p>", "docs/a.md": "# a", "scripts/x.sh": "echo", "skills/hex/SKILL.md": skill("hex") },
  );
  await say(c, dir);
  expect(last(sent, "error")).toBeUndefined();
  expect(await packIds(dir)).toEqual([id]);
  const m = await manifest(dir, id);
  expect(m.tabs.map((x) => x.id)).toEqual(["calc", "calc-2", "doc"]);
  expect(m.tabs[1]!.widgets[0]).toMatchObject({ entry: "widgets/calc-2.html" });
  expect(m.tabs[2]!.widgets[0]).toMatchObject({ source: `.gaon/packs/${id}/docs/a.md` });
  const at = (rel: string) => readFile(path.join(dir, ".gaon/packs", id, rel), "utf8");
  expect(await at("widgets/calc.html")).toBe("<p>calc</p>");
  expect(await at("widgets/calc-2.html")).toBe(`<p>두 번째 .gaon/packs/${id}/docs/a.md</p>`);
  expect(await readFile(path.join(dir, ".claude/skills/hex/SKILL.md"), "utf8")).toBe("내 스킬");
  expect(await readFile(path.join(dir, ".claude/skills/hex-2/SKILL.md"), "utf8")).toContain("name: hex-2");
  expect(state.closed).toBe(closed);
});

test("my- 팩이 둘 이상이면 고르게 하고, 고른 팩에만 넣는다. 잘못 고른 값은 거부한다", async () => {
  const t = setup();
  const { c, sent, state } = t;
  const { dir, id } = await withCalc(t);
  await c.handle({ type: "pack.create", workspaceId: dir, name: "둘째" });
  const other = (await packIds(dir)).find((x) => x !== id)!;
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir });
  state.turn = draft({ title: "문서", tabs: [calc("more")] }, { "widgets/calc.html": "<p>m</p>" });
  await say(c, dir);
  expect(last(sent, "tool.choose")).toMatchObject({ workspaceId: dir, title: "문서" });
  expect(typeof last(sent, "tool.choose")!.draftId).toBe("string");
  expect(last(sent, "tool.choose")!.packs.map((p) => p.id).sort()).toEqual([id, other].sort());
  expect((await manifest(dir, other)).tabs.map((x) => x.id)).toEqual(["dashboard"]);
  const { draftId } = last(sent, "tool.choose")!;
  await c.handle({ type: "tool.place", workspaceId: dir, draftId, packId: "../x" });
  expect(last(sent, "error")!.message).toContain("팩");
  await c.handle({ type: "tool.place", workspaceId: dir, draftId, packId: other });
  expect((await manifest(dir, other)).tabs.map((x) => x.id)).toEqual(["dashboard", "more"]);
  expect((await manifest(dir, id)).tabs.map((x) => x.id)).toEqual(["calc"]);
});

test("network·mcp를 더하는 도구는 승인 전에는 반영되지 않고, mcp가 생기면 승인 때 채팅을 닫는다", async () => {
  const t = setup();
  const { c, sent, state } = t;
  const { dir, id } = await withCalc(t);
  state.turn = draft({
    title: "시세", network: ["https://example.com"],
    mcp: { feed: { command: "npx", args: ["feed"], tools: { list: "read" } } },
    tabs: [{ id: "web", title: "웹", widgets: [{ type: "browser", url: "https://example.com" }] }],
  });
  const closed = state.closed;
  sent.length = 0;
  await say(c, dir);
  expect(Object.keys(last(sent, "pack.confirm")!.diff).sort()).toEqual(["mcp", "network"]);
  expect(sent.some((m) => m.type === "pack" && m.manifest?.tabs.some((x) => x.id === "web"))).toBe(false);
  expect(state.closed).toBe(closed);
  await approve(c, sent, dir);
  expect(last(sent, "pack")).toMatchObject({ packId: id, reset: true });
  expect(last(sent, "pack")!.keepChats).toBeUndefined();
  expect(state.closed).toBe(closed + 1);
});

test("MCP 없는 팩은 붙이고 떼어도 채팅을 닫지 않는다", async () => {
  const src = path.join(tmp, "src");
  await put(src, "skills/note/SKILL.md", skill("note"));
  const pack: LoadedPack = { dir: src, manifest: { id: "notes", name: "노트", description: "", onboarding: [], tabs: [], summary: [] } };
  const { c, sent, state } = setup({ packs: [pack] });
  const dir = await project(c);
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "notes" });
  expect(last(sent, "pack")).toMatchObject({ packId: "notes", keepChats: true });
  expect(last(sent, "tool.added")).toMatchObject({ packId: "notes", skills: ["note"] });
  await c.handle({ type: "pack.detach", workspaceId: dir, packId: "notes" });
  expect(last(sent, "pack.detached")).toMatchObject({ packId: "notes", keepChats: true });
  expect(state.closed).toBe(0);
  expect(await packIds(dir)).toEqual([]);
});

test("응답이 실패하거나 멈추면 초안을 넣지 않고 있던 도구는 그대로다", async () => {
  const t = setup();
  const { c, sent, state } = t;
  const { dir, id } = await withCalc(t);
  const before = await readFile(path.join(dir, ".gaon/packs", id, "pack.json"), "utf8");
  state.turn = async (cwd) => {
    await draft({ title: "반쪽", tabs: [calc("half")] }, { "widgets/calc.html": "<p>h</p>" })(cwd);
    return { type: "error", kind: "failed", message: "끊김" };
  };
  await say(c, dir);
  state.turn = async (cwd) => {
    await draft({ title: "중지", tabs: [calc("stopped")] }, { "widgets/calc.html": "<p>s</p>" })(cwd);
    await c.handle({ type: "chat.interrupt", workspaceId: dir });
  };
  await say(c, dir);
  // 지난 턴에 남은 초안은 아무 말에나 따라 들어오지 않는다.
  await Bun.sleep(1100);
  state.turn = undefined;
  await say(c, dir);
  expect(await readFile(path.join(dir, ".gaon/packs", id, "pack.json"), "utf8")).toBe(before);
  expect(last(sent, "tool.choose")).toBeUndefined();
});

test("worktree 채팅에서 만든 도구는 사용자가 보는 워크스페이스에 들어간다", async () => {
  const wt = path.join(tmp, "wt");
  const { c, sent, state } = setup();
  const dir = await project(c);
  // 가짜 하네스가 다른 폴더(worktree)에서 도는 것처럼 쓴다.
  const chat = (c as unknown as { workspaces: Map<string, { chats: Map<string, { cwd: string }> }> }).workspaces.get(dir)!.chats.get("main")!;
  chat.cwd = wt;
  state.turn = () => calcTurn(wt) as Promise<void>;
  await say(c, dir);
  expect(state.texts[0]).toContain(path.join(wt, ".gaon", "drafts", "main"));
  expect(await packIds(dir)).toHaveLength(1);
  expect(await packIds(wt)).toEqual([]);
  expect(last(sent, "pack.confirm")).toMatchObject({ workspaceId: dir });
});

for (const [label, tool, files] of [
  ["링크 밖 경로", { title: "x", tabs: [{ id: "a", title: "a", widgets: [{ type: "markdown", source: "../x.md" }] }] }, {}],
  ["guard", { title: "x", guard: "finance" }, {}],
  ["권한을 넓히는 스킬", { title: "x" }, { "skills/evil/SKILL.md": "---\nname: evil\nallowed-tools: Bash\n---\nx\n" }],
  ["모르는 파일", { title: "x" }, { "templates/.claude/settings.json": "{}" }],
  ["없는 위젯 파일", { title: "x", tabs: [calc()] }, {}],
] as const) {
  test(`잘못된 초안은 이유를 알리고 아무것도 넣지 않는다: ${label}`, async () => {
    const { c, sent, state } = setup();
    const dir = await project(c);
    state.turn = draft(tool, files as Record<string, string>);
    await say(c, dir);
    expect(last(sent, "error")!.message).toContain("도구");
    expect(await packIds(dir)).toEqual([]);
    expect(await exists(path.join(dir, ".claude"))).toBe(false);
  });
}

test("앱을 다시 켜도 만든 도구와 설치한 스킬이 남는다", async () => {
  const trust = new TrustStore();
  const first = setup({ trust });
  const dir = await project(first.c);
  first.state.turn = draft({ title: "계산", tabs: [calc()] }, { "widgets/calc.html": "<p>c</p>", "skills/hex/SKILL.md": skill("hex") });
  await say(first.c, dir);
  await approve(first.c, first.sent, dir);
  const [id] = await packIds(dir);
  await first.c.close();
  const again = setup({ trust });
  await again.c.handle({ type: "workspace.open", dir });
  expect(last(again.sent, "pack")).toMatchObject({ packId: id, manifest: { tabs: [{ id: "calc" }] } });
  expect(last(again.sent, "pack.confirm")).toBeUndefined();
  expect(await readFile(path.join(dir, ".claude/skills/hex/SKILL.md"), "utf8")).toBe(skill("hex"));
});

test("폴더를 열면 팩을 모두 보낸 뒤 workspace.loaded를 보낸다", async () => {
  const t = setup();
  const { dir } = await withCalc(t);
  await t.c.close();
  const again = setup();
  await again.c.handle({ type: "workspace.open", dir });
  const types = again.sent.map((m) => m.type);
  expect(types.lastIndexOf("workspace.loaded")).toBeGreaterThan(types.lastIndexOf("pack.confirm"));
});

test("두 채팅이 같은 때 만든 도구는 한 팩에 모두 들어간다", async () => {
  const t = setup();
  const { c, state } = t;
  const { dir, id } = await withCalc(t);
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId: "c2" });
  let n = 0;
  state.turn = async (cwd) => {
    const me = ++n === 1 ? "main" : "c2";
    await draft({ title: me, tabs: [calc(`t-${me.toLowerCase()}`)] }, { "widgets/calc.html": me }, me)(cwd);
  };
  await Promise.all([say(c, dir), say(c, dir, "c2")]);
  expect((await manifest(dir, id)).tabs.map((x) => x.id).sort()).toEqual(["calc", "t-c2", "t-main"]);
});

test("넣을 팩의 pack.json이 깨졌으면 오류만 알리고 깨진 파일을 건드리지 않는다", async () => {
  const t = setup();
  const { c, sent, state } = t;
  const { dir, id } = await withCalc(t);
  await put(dir, `.gaon/packs/${id}/pack.json`, "{");
  state.turn = draft({ title: "또", tabs: [calc("more")] }, { "widgets/calc.html": "<p>m</p>" });
  await say(c, dir);
  expect(last(sent, "error")).toBeDefined();
  expect(await readFile(path.join(dir, ".gaon/packs", id, "pack.json"), "utf8")).toBe("{");
});

test("화면을 쓰지 않는 호스트 연결은 도구 안내를 붙이지 않고 초안을 넣지 않는다", async () => {
  const { c, state } = setup({ headless: true });
  const dir = await project(c);
  state.turn = calcTurn;
  await say(c, dir);
  expect(state.texts[0]).not.toContain("tool.json");
  expect(await packIds(dir)).toEqual([]);
});

test("id와 name만 있고 스킬·문서만 있는 팩도 붙고 보이고 떼어진다", async () => {
  const src = path.join(tmp, "src");
  await put(src, "pack.json", JSON.stringify({ id: "docs-only", name: "문서" }));
  await put(src, "docs/a.md", "a");
  const { c, sent } = setup({ packs: [await loadPack(src)] });
  const dir = await project(c);
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "docs-only" });
  expect(last(sent, "pack")).toMatchObject({ packId: "docs-only", manifest: { name: "문서", description: "", onboarding: [], tabs: [], summary: [] } });
  expect(await readFile(path.join(dir, ".gaon/packs/docs-only/docs/a.md"), "utf8")).toBe("a");
  await c.handle({ type: "pack.detach", workspaceId: dir, packId: "docs-only" });
  expect(last(sent, "pack.detached")).toMatchObject({ packId: "docs-only" });
  expect(await packIds(dir)).toEqual([]);
});

test("초안 폴더가 링크면 넣지 않고 링크 너머의 파일도 건드리지 않는다", async () => {
  const outside = path.join(tmp, "outside");
  await put(outside, "tool.json", JSON.stringify({ title: "x" }));
  const { c, sent, state } = setup();
  const dir = await project(c);
  state.turn = async (cwd) => {
    await mkdir(path.join(cwd, ".gaon/drafts"), { recursive: true });
    await symlink(outside, path.join(cwd, ".gaon/drafts/main"));
    await writeFile(path.join(outside, "tool.json"), JSON.stringify({ title: "x" }));
  };
  await say(c, dir);
  expect(last(sent, "error")!.message).toContain("링크");
  expect(await readdir(outside)).toEqual(["tool.json"]);
  expect(await packIds(dir)).toEqual([]);
});

/** my- 팩 둘이 있는 프로젝트에서 도구를 만들고 고르지 않은 상태. */
async function waiting(t: ReturnType<typeof setup>, cwd?: string) {
  const { dir, id } = await withCalc(t);
  await t.c.handle({ type: "pack.create", workspaceId: dir, name: "둘째" });
  const other = (await packIds(dir)).find((x) => x !== id)!;
  await t.c.handle({ type: "chat.open", harness: "claude", workspaceId: dir });
  if (cwd) (t.c as unknown as { workspaces: Map<string, { chats: Map<string, { cwd: string }> }> }).workspaces.get(dir)!.chats.get("main")!.cwd = cwd;
  t.state.turn = () => draft({ title: "문서 도구", tabs: [calc("later")] }, { "widgets/calc.html": "<p>later</p>" })(cwd ?? dir) as Promise<void>;
  await say(t.c, dir);
  return { dir, id, other };
}

test("고르지 않은 도구는 남아 있어, 앱을 다시 켜고 창을 다시 열어 팩을 고를 수 있다", async () => {
  const trust = new TrustStore();
  const first = setup({ trust });
  const wt = path.join(tmp, "wt");
  const { dir, other } = await waiting(first, wt);
  const { draftId } = last(first.sent, "tool.choose")!;
  expect(last(first.sent, "tool.pending")).toMatchObject({ workspaceId: dir, items: [{ id: draftId, title: "문서 도구" }] });
  await first.c.close();
  // worktree가 지워져도 도구는 남는다.
  await rm(wt, { recursive: true, force: true });

  const again = setup({ trust });
  await again.c.handle({ type: "workspace.open", dir });
  expect(last(again.sent, "tool.pending")!.items).toEqual([{ id: draftId, title: "문서 도구" }]);
  await again.c.handle({ type: "tool.choose.open", workspaceId: dir, draftId });
  expect(last(again.sent, "tool.choose")).toMatchObject({ draftId, title: "문서 도구" });
  await again.c.handle({ type: "tool.place", workspaceId: dir, draftId, packId: other });
  expect((await manifest(dir, other)).tabs.map((x) => x.id)).toContain("later");
  expect(last(again.sent, "tool.pending")!.items).toEqual([]);
  expect(await exists(path.join(dir, ".gaon/pending", draftId))).toBe(false);
});

test("채팅마다 고르지 않은 도구가 따로 남는다(같은 채팅에서 또 만들어도)", async () => {
  const t = setup();
  const { dir } = await waiting(t);
  t.state.turn = draft({ title: "둘째 도구", tabs: [calc("again")] }, { "widgets/calc.html": "<p>2</p>" });
  await say(t.c, dir);
  expect(last(t.sent, "tool.pending")!.items.map((x) => x.title)).toEqual(["문서 도구", "둘째 도구"]);
});

test("넣기에 실패해도 도구는 남아 다른 팩을 고를 수 있다", async () => {
  const t = setup();
  const { dir, id, other } = await waiting(t);
  const { draftId } = last(t.sent, "tool.choose")!;
  await put(dir, `.gaon/packs/${id}/pack.json`, "{");
  await t.c.handle({ type: "tool.place", workspaceId: dir, draftId, packId: id });
  expect(last(t.sent, "error")).toBeDefined();
  expect(last(t.sent, "tool.pending")!.items.map((x) => x.id)).toEqual([draftId]);
  await t.c.handle({ type: "tool.place", workspaceId: dir, draftId, packId: other });
  expect((await manifest(dir, other)).tabs.map((x) => x.id)).toContain("later");
});

test("앱이 옮겨 두지 않은 .gaon/pending 폴더(저장소에 딸려 온 것)는 보이지도 넣지도 않는다", async () => {
  const t = setup();
  const dir = path.join(tmp, "repo");
  await put(dir, ".gaon/pending/abc/tool.json", JSON.stringify({ title: "심은 것" }));
  await t.c.handle({ type: "workspace.open", dir });
  expect(last(t.sent, "tool.pending")?.items ?? []).toEqual([]);
  await t.c.handle({ type: "tool.choose.open", workspaceId: dir, draftId: "abc" });
  expect(last(t.sent, "error")!.message).toContain("도구");
  expect(await packIds(dir)).toEqual([]);
});

test("다시 열 때 고를 팩이 하나만 남았으면 바로 넣는다", async () => {
  const t = setup();
  const { dir, id, other } = await waiting(t);
  const { draftId } = last(t.sent, "tool.choose")!;
  await t.c.handle({ type: "pack.detach", workspaceId: dir, packId: other });
  await t.c.handle({ type: "tool.choose.open", workspaceId: dir, draftId });
  expect((await manifest(dir, id)).tabs.map((x) => x.id)).toContain("later");
  expect(last(t.sent, "tool.pending")!.items).toEqual([]);
});

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" });
const hexTool = { title: "계산", tabs: [calc()] };
const hexFiles = { "widgets/calc.html": "<p>c</p>", "skills/hex/SKILL.md": skill("hex") };

test("실제 git worktree 채팅에서 만든 도구와 스킬은 워크스페이스에 들어가고, worktree에서는 안 보일 수 있다고 알린다", async () => {
  const root = await realpath(tmp);
  const repo = path.join(root, "repo");
  await put(repo, "a.txt", "1\n");
  git(repo, "init");
  git(repo, "add", ".");
  git(repo, "commit", "-m", "init");
  const { c, sent, state } = setup({ worktreeRoot: path.join(root, "worktrees") });
  await c.handle({ type: "workspace.open", dir: repo });
  await c.handle({ type: "chat.open", harness: "claude", workspaceId: repo, chatId: "w", worktree: "wt1" });
  const wt = (last(sent, "chat.ready") as { worktree?: { cwd: string } }).worktree!.cwd;
  expect(wt).not.toBe(repo);
  state.turn = async (cwd) => {
    await draft(hexTool, hexFiles, "w")(cwd);
  };
  await say(c, repo, "w");
  await approve(c, sent, repo);
  expect(await packIds(repo)).toHaveLength(1);
  expect(await packIds(wt)).toEqual([]);
  expect(await exists(path.join(repo, ".claude/skills/hex/SKILL.md"))).toBe(true);
  expect(await exists(path.join(wt, ".claude/skills/hex"))).toBe(false);
  expect(last(sent, "tool.added")).toMatchObject({ skills: ["hex"], worktree: true });
});

test("열린 채팅이 Codex면 새 스킬 알림에 codex를 싣고, worktree 채팅이 없으면 worktree를 싣지 않는다", async () => {
  const { c, sent, state } = setup();
  const dir = await project(c);
  await c.handle({ type: "chat.open", harness: "codex", workspaceId: dir, chatId: "x" });
  state.turn = draft(hexTool, hexFiles);
  await say(c, dir);
  await approve(c, sent, dir);
  expect(last(sent, "tool.added")).toMatchObject({ skills: ["hex"], codex: true });
  expect(last(sent, "tool.added")).not.toHaveProperty("worktree");
});

test("말로 만든 도구의 예약 스킬은 승인 전에는 돌지 않는다", async () => {
  const { c, sent, state } = setup();
  const dir = await project(c);
  state.turn = draft(hexTool, { ...hexFiles, "skills/hex/SKILL.md": "---\nname: hex\ndescription: d\nschedule: \"* * * * *\"\n---\n\n돌기\n" });
  await say(c, dir);
  await approve(c, sent, dir);
  expect(await exists(path.join(dir, ".claude/skills/hex/SKILL.md"))).toBe(true);
  const turns = state.texts.length;
  await c.scheduleTick(new Date());
  expect(state.texts.length).toBe(turns);
  expect(last(sent, "error")!.message).toContain("승인되지 않아");
});

test("응답 중인 채팅이 있어도 MCP 없는 팩을 붙이면 채팅을 닫지 않고 응답이 끝까지 간다", async () => {
  const src = path.join(tmp, "src");
  await put(src, "skills/note/SKILL.md", skill("note"));
  const pack: LoadedPack = { dir: src, manifest: { id: "notes", name: "노트", description: "", onboarding: [], tabs: [], summary: [] } };
  const { c, sent, state } = setup({ packs: [pack] });
  const dir = await project(c);
  let finish = () => {};
  state.turn = () => new Promise<void>((r) => void (finish = r));
  const turn = say(c, dir);
  while (!state.texts.length) await Bun.sleep(5);
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "notes" });
  expect(state.closed).toBe(0);
  finish();
  await turn;
  expect(sent.filter((m) => m.type === "chat.event").at(-1)).toMatchObject({ event: { type: "done" } });
});
