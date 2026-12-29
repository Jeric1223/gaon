// 붙은 팩들에서 골라 새 내 팩으로 묶어 다른 폴더에 붙이는 흐름.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdtemp, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { riskOf } from "../shared/maker";
import type { LoadedPack, PackManifest } from "../shared/pack";
import type { ChatEvent, ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import { writeBundle } from "./packs/bundle";
import { loadPack } from "./packs/loader";
import { TrustStore } from "./packs/trust";

let tmp: string;
const open: Connection[] = [];
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "bundle-"));
});
afterEach(async () => {
  for (const c of open.splice(0)) await c.close();
  await rm(tmp, { recursive: true, force: true });
});

const exists = async (p: string) => !!(await stat(p).catch(() => null));
const last = <T extends ServerMsg["type"]>(sent: ServerMsg[], type: T) => sent.filter((m) => m.type === type).at(-1) as Extract<ServerMsg, { type: T }> | undefined;
const put = async (root: string, rel: string, text: string) => {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), text);
};
const read = (root: string, rel: string) => readFile(path.join(root, rel), "utf8");
const skill = (name: string, body = "본문") => `---\nname: ${name}\ndescription: d\n---\n\n${name} ${body}\n`;
const users = () => path.join(tmp, "user-packs");

function setup(over: Partial<ConnectionDeps> = {}) {
  const sent: ServerMsg[] = [];
  const state = { closed: 0 };
  const deps: ConnectionDeps = {
    packs: [],
    userPacksDir: users(),
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: () => ({
        async *send(): AsyncGenerator<ChatEvent> {
          yield { type: "done" };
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
  return { c, sent, state, deps };
}
type T = ReturnType<typeof setup>;

async function folder(c: Connection, name: string) {
  const dir = path.join(tmp, name);
  await mkdir(dir, { recursive: true });
  await c.handle({ type: "workspace.open", dir });
  return dir;
}
const manifest = (over: Partial<PackManifest> & { id: string }): PackManifest => ({ name: over.id, description: "", onboarding: [], tabs: [], summary: [], ...over });
const custom = (id: string, extra: object = {}) => ({ id, title: `${id} 화면`, widgets: [{ type: "custom" as const, entry: `widgets/${id}.html`, permissions: [] as [], ...extra }] });

/** 내 팩 폴더 밖의 원본 팩을 만들어 저장된 팩으로 둔다. */
async function source(t: T, m: PackManifest, files: Record<string, string>) {
  const dir = path.join(tmp, "sources", m.id);
  await put(dir, "pack.json", JSON.stringify(m));
  for (const [rel, text] of Object.entries(files)) await put(dir, rel, text);
  const pack: LoadedPack = await loadPack(dir);
  t.deps.packs.push(pack);
  return pack;
}
/** 폴더에 붙이고 확인 창이 뜨면 승인한다. */
async function attach(t: T, dir: string, packId: string) {
  t.sent.length = 0;
  await t.c.handle({ type: "pack.attach", workspaceId: dir, packId });
  const confirm = last(t.sent, "pack.confirm");
  if (confirm) await t.c.handle({ type: "pack.trust", workspaceId: dir, packId: confirm.packId, fingerprint: confirm.fingerprint });
}
async function items(t: T, dir: string) {
  await t.c.handle({ type: "bundle.list", workspaceId: dir });
  return last(t.sent, "bundle.items")!.items;
}
async function preview(t: T, dir: string, picks: string[], name = "묶음") {
  t.sent.length = 0;
  await t.c.handle({ type: "bundle.preview", workspaceId: dir, name, items: picks });
  return last(t.sent, "bundle.preview")!;
}
/** 미리 보고 모두 확인해 저장한 새 팩의 id. */
async function save(t: T, dir: string, picks: string[], name = "묶음") {
  const { preview: p, error } = await preview(t, dir, picks, name);
  if (!p) throw new Error(error);
  const before = new Set(t.deps.packs.map((x) => x.manifest.id));
  await t.c.handle({ type: "bundle.save", workspaceId: dir, name, items: picks, confirmed: { commitTools: p.commitTools, commands: p.commands }, fingerprint: p.fingerprint });
  expect(last(t.sent, "bundle.preview")!.error).toBeUndefined();
  return t.deps.packs.map((x) => x.manifest.id).find((x) => !before.has(x))!;
}
const saved = async () => (await readdir(users()).catch(() => [])).sort();

const two = () =>
  manifest({
    id: "my-two", name: "도구 둘",
    tabs: [
      { ...custom("calc"), widgets: [...custom("calc").widgets, { type: "markdown", source: ".gaon/packs/my-two/docs/calc.md" }] },
      custom("other"),
    ],
  });
const twoFiles = {
  "widgets/calc.html": "<p>calc</p>",
  "widgets/other.html": "<p>other</p>",
  "skills/hex/SKILL.md": skill("hex", "`.gaon/packs/my-two/scripts/hex.sh` 실행"),
  "skills/oth/SKILL.md": skill("oth"),
  "scripts/hex.sh": "echo hex\n",
  "scripts/other.sh": "echo other\n",
  "docs/calc.md": "# calc\n",
  "docs/other.md": "# other\n",
};

test("도구 둘 중 하나만 묶어 다른 폴더에 붙이면 화면·스킬·스크립트·문서가 있고 고르지 않은 것은 없다. 원본은 그대로다", async () => {
  const t = setup();
  await source(t, two(), twoFiles);
  const a = await folder(t.c, "a");
  await attach(t, a, "my-two");
  const before = await read(a, ".gaon/packs/my-two/pack.json");
  const list = await items(t, a);
  expect(list.map((i) => i.id)).toContain("screen:my-two:calc");
  const id = await save(t, a, ["screen:my-two:calc", "skill:my-two:hex"], "계산기만");
  expect(id).toStartWith("my-");
  expect(id).not.toBe("my-two");
  expect(last(t.sent, "bundle.saved")).toMatchObject({ workspaceId: a, name: "계산기만" });
  expect(last(t.sent, "packs")!.list.map((p) => p.id)).toContain(id);

  const b = await folder(t.c, "b");
  await attach(t, b, id);
  const at = `.gaon/packs/${id}`;
  const m = JSON.parse(await read(b, `${at}/pack.json`)) as PackManifest;
  expect(m.tabs.map((x) => x.id)).toEqual(["calc"]);
  expect(m.tabs[0]!.widgets[1]).toEqual({ type: "markdown", source: `${at}/docs/calc.md` });
  expect(await read(b, `${at}/widgets/calc.html`)).toBe("<p>calc</p>");
  expect(await read(b, `${at}/docs/calc.md`)).toBe("# calc\n");
  expect(await read(b, `${at}/scripts/hex.sh`)).toBe("echo hex\n");
  expect(await read(b, ".claude/skills/hex/SKILL.md")).toContain(`${at}/scripts/hex.sh`);
  for (const gone of [`${at}/widgets/other.html`, `${at}/docs/other.md`, `${at}/scripts/other.sh`, ".claude/skills/oth"]) expect(await exists(path.join(b, gone))).toBe(false);
  expect(await read(a, ".gaon/packs/my-two/pack.json")).toBe(before);
  expect(await read(a, ".claude/skills/hex/SKILL.md")).toContain(".gaon/packs/my-two/scripts/hex.sh");
});

test("묶은 팩을 붙였다 떼어도 원래 있던 파일과 고친 스킬의 내용은 그대로다", async () => {
  const t = setup();
  await source(t, two(), twoFiles);
  const a = await folder(t.c, "a");
  await attach(t, a, "my-two");
  // 프로젝트에서 고친 스킬은 고친 내용이 담긴다.
  await put(a, ".claude/skills/hex/SKILL.md", skill("hex", "고친 본문"));
  const id = await save(t, a, ["skill:my-two:hex", "skill:my-two:oth"]);
  const b = await folder(t.c, "b");
  await put(b, ".claude/skills/oth/SKILL.md", "원래 스킬\n");
  await put(b, "note.md", "원래 파일\n");
  await attach(t, b, id);
  expect(last(t.sent, "pack.skipped")!.files).toEqual([".claude/skills/oth/"]);
  expect(await read(b, ".claude/skills/hex/SKILL.md")).toBe(skill("hex", "고친 본문"));
  await put(b, ".claude/skills/hex/SKILL.md", "붙인 뒤에 고침\n");
  await t.c.handle({ type: "pack.detach", workspaceId: b, packId: id });
  expect(await read(b, ".claude/skills/oth/SKILL.md")).toBe("원래 스킬\n");
  expect(await read(b, ".claude/skills/hex/SKILL.md")).toBe("붙인 뒤에 고침\n");
  expect(await read(b, "note.md")).toBe("원래 파일\n");
});

test("링크로 폴더 밖을 읽는 팩은 묶지 않고 아무것도 남기지 않는다", async () => {
  const t = setup();
  await source(t, two(), twoFiles);
  const a = await folder(t.c, "a");
  await attach(t, a, "my-two");
  await put(tmp, "outside.txt", "비밀");
  for (const rel of ["widgets/calc.html", "docs/calc.md"]) {
    const file = path.join(a, ".gaon/packs/my-two", rel);
    const keep = await readFile(file);
    await rm(file);
    await symlink(path.join(tmp, "outside.txt"), file);
    expect((await preview(t, a, ["screen:my-two:calc"])).error).toContain("링크");
    await rm(file);
    await writeFile(file, keep);
  }
  await rm(path.join(a, ".gaon/packs/my-two/scripts"), { recursive: true });
  await symlink(tmp, path.join(a, ".gaon/packs/my-two/scripts"));
  expect((await preview(t, a, ["screen:my-two:calc"])).error).toContain("링크");
  await t.c.handle({ type: "bundle.list", workspaceId: a });
  expect(last(t.sent, "bundle.preview")!.error).toContain("링크");
  expect(await saved()).toEqual([]);
});

test("위험한 스킬은 묶지 않는다", async () => {
  const t = setup();
  await source(t, two(), twoFiles);
  const a = await folder(t.c, "a");
  await attach(t, a, "my-two");
  await put(a, ".claude/skills/hex/SKILL.md", "---\nname: hex\nallowed-tools: Bash\n---\n");
  expect((await preview(t, a, ["skill:my-two:hex"])).error).toContain("allowed-tools");
  expect(await saved()).toEqual([]);
});

const market = () =>
  manifest({
    id: "my-mk", name: "시장", secrets: ["KEY", "UNUSED"], secretHelp: { KEY: { label: "키" }, UNUSED: { label: "x" } }, onboarding: ["secrets"],
    network: ["https://api.example.com"],
    mcp: { feed: { command: "npx", args: ["-y", "feed"], env: ["KEY"], tools: { quote: "read", buy: "commit" } }, spare: { command: "spare", args: [], env: ["UNUSED"], tools: { other: "read" } } },
    records: [{ name: "px", tool: "quote", every: "1d", pick: { p: "price" } }],
    tabs: [custom("quote", { permissions: ["tool.read"], tools: ["quote"] }), { id: "plain", title: "메모", widgets: [{ type: "markdown", source: "goals.md" }] }],
  });
const marketFiles = { "widgets/quote.html": '<script>gaon.csv(".gaon/records/px.csv");gaon.read("goals.md")</script>' };

test("고른 화면에 필요한 선언만 담고, 미리 보기는 네트워크·명령·commit 도구·함께 가지 않는 파일을 알린다", async () => {
  const t = setup();
  await source(t, market(), marketFiles);
  const a = await folder(t.c, "a");
  await attach(t, a, "my-mk");
  const p = (await preview(t, a, ["screen:my-mk:quote"])).preview!;
  expect(p.network).toEqual(["https://api.example.com"]);
  expect(p.commands).toEqual(["npx -y feed"]);
  expect(p.scripts).toEqual([]);
  expect(p.commitTools).toEqual(["buy"]);
  expect(p.notices.join()).toContain("goals.md");
  const id = await save(t, a, ["screen:my-mk:quote"]);
  const m = (await loadPack(path.join(users(), id))).manifest;
  expect(Object.keys(m.mcp!)).toEqual(["feed"]);
  expect(m.mcp!.feed).toEqual(market().mcp!.feed!);
  expect(m.secrets).toEqual(["KEY"]);
  expect(Object.keys(m.secretHelp!)).toEqual(["KEY"]);
  expect(m.records!.map((r) => r.name)).toEqual(["px"]);
  const plain = await save(t, a, ["screen:my-mk:plain"], "메모");
  const only = (await loadPack(path.join(users(), plain))).manifest;
  expect([only.mcp, only.secrets, only.network, only.records]).toEqual([undefined, undefined, undefined, undefined]);
  expect(riskOf(only)).toEqual({ commitTools: [], commands: [] });
});

test("commit 도구와 명령을 모두 확인하지 않았거나 미리 본 뒤 내용이 바뀌면 저장하지 않는다", async () => {
  const t = setup();
  await source(t, market(), marketFiles);
  const a = await folder(t.c, "a");
  await attach(t, a, "my-mk");
  const picks = ["screen:my-mk:quote"];
  const p = (await preview(t, a, picks)).preview!;
  const send = (confirmed: object, fingerprint = p.fingerprint) => t.c.handle({ type: "bundle.save", workspaceId: a, name: "묶음", items: picks, confirmed: confirmed as never, fingerprint });
  for (const confirmed of [{ commitTools: [], commands: p.commands }, { commitTools: p.commitTools, commands: ["npx"] }, {}]) {
    await send(confirmed);
    expect(last(t.sent, "bundle.preview")!.error).toContain("확인");
  }
  await put(a, ".gaon/packs/my-mk/widgets/quote.html", "<p>바뀜</p>");
  await send({ commitTools: p.commitTools, commands: p.commands });
  expect(last(t.sent, "bundle.preview")!.error).toContain("바뀌었습니다");
  expect(await saved()).toEqual([]);
});

test("잘못된 값과 저장 실패는 반쯤 저장된 팩을 남기지 않는다", async () => {
  const t = setup();
  await source(t, two(), twoFiles);
  const a = await folder(t.c, "a");
  await attach(t, a, "my-two");
  expect((await preview(t, a, ["screen:my-two:../x"])).error).toContain("묶을 수 없는");
  expect((await preview(t, a, [])).error).toContain("하나 이상");
  expect((await preview(t, a, "x" as never)).error).toContain("올바르지");
  expect((await preview(t, a, ["screen:my-two:calc"], " ")).error).toContain("이름");
  const p = (await preview(t, a, ["screen:my-two:calc"])).preview!;
  await mkdir(users(), { recursive: true });
  await chmod(users(), 0o500);
  await t.c.handle({ type: "bundle.save", workspaceId: a, name: "묶음", items: ["screen:my-two:calc"], confirmed: { commitTools: [], commands: [] }, fingerprint: p.fingerprint });
  await chmod(users(), 0o700);
  expect(last(t.sent, "bundle.preview")!.error).toBeTruthy();
  expect(await saved()).toEqual([]);
});

test("다른 팩끼리 이름이 같은 MCP·파일의 내용이 다르거나 guard가 다르면 합치지 않는다", async () => {
  const t = setup();
  const server = (args: string[], tools: Record<string, "read" | "commit"> = { q: "read" }) => ({ command: "npx", args, tools });
  const make = (id: string, m: Partial<PackManifest>, html: string) =>
    source(t, manifest({ id, tabs: [custom("w", { permissions: ["tool.read"], tools: Object.keys(Object.values(m.mcp ?? {})[0]?.tools ?? {}) })], ...m }), { "widgets/w.html": html });
  await make("my-a", { mcp: { s: server(["a"]) } }, "<p>a</p>");
  await make("my-b", { mcp: { s: server(["b"]) } }, "<p>a</p>");
  await make("my-c", { mcp: { c: server(["c"], { buy: "commit" }) }, guard: "finance" }, "<p>a</p>");
  await make("my-d", { mcp: { d: server(["d"], { sell: "commit" }) } }, "<p>a</p>");
  await make("my-e", {}, "<p>e</p>");
  const a = await folder(t.c, "a");
  for (const id of ["my-a", "my-b", "my-c", "my-d", "my-e"]) await attach(t, a, id);
  const pick = (...ids: string[]) => ids.map((id) => `screen:${id}:w`);
  expect((await preview(t, a, pick("my-a", "my-b"))).error).toContain("MCP(s)");
  expect((await preview(t, a, pick("my-c", "my-d"))).error).toContain("guard");
  expect((await preview(t, a, pick("my-a", "my-e"))).error).toContain("widgets/w.html");
  expect((await preview(t, a, pick("my-c"))).preview!.commitTools).toEqual(["buy"]);
  expect(await saved()).toEqual([]);
});

test("MCP 없는 묶음은 채팅을 닫지 않고, MCP 있는 묶음은 승인한 뒤에야 반영하며 채팅을 닫는다", async () => {
  const t = setup();
  await source(t, two(), twoFiles);
  await source(t, market(), marketFiles);
  const a = await folder(t.c, "a");
  await attach(t, a, "my-two");
  await attach(t, a, "my-mk");
  const plain = await save(t, a, ["screen:my-two:other"], "p");
  const withMcp = await save(t, a, ["screen:my-mk:quote"], "m");
  const b = await folder(t.c, "b");
  await t.c.handle({ type: "chat.open", harness: "claude", workspaceId: b });
  await attach(t, b, plain);
  expect(t.state.closed).toBe(0);
  await attach(t, b, withMcp);
  expect(t.state.closed).toBe(1);
  // 붙인 뒤의 network·mcp 변경은 승인해야 반영된다.
  await t.c.handle({ type: "chat.open", harness: "claude", workspaceId: b });
  t.sent.length = 0;
  const file = `.gaon/packs/${withMcp}/pack.json`;
  const m = JSON.parse(await read(b, file)) as PackManifest;
  await put(b, file, JSON.stringify({ ...m, network: "any", mcp: { feed: { ...m.mcp!.feed!, args: ["other"] } } }));
  for (let i = 0; i < 100 && !last(t.sent, "pack.confirm"); i++) await Bun.sleep(20);
  const confirm = last(t.sent, "pack.confirm")!;
  expect(Object.keys(confirm.diff)).toEqual(expect.arrayContaining(["mcp", "network"]));
  expect(t.sent.some((x) => x.type === "pack" && x.packId === withMcp)).toBe(false);
  expect(t.state.closed).toBe(1);
  await t.c.handle({ type: "pack.trust", workspaceId: b, packId: withMcp, fingerprint: confirm.fingerprint });
  expect(t.state.closed).toBe(2);
});

test("금융 팩에서 도구를 묶어도 guard와 commit 등급이 그대로이고, 원래 팩은 그대로 열린다", async () => {
  const finance = await loadPack(path.join(import.meta.dir, "../packs/finance"));
  const t = setup({ packs: [finance] });
  const a = await folder(t.c, "a");
  await attach(t, a, "finance");
  const list = await items(t, a);
  expect(list.map((i) => i.id)).not.toContain("screen:finance:chat");
  const id = await save(t, a, ["screen:finance:orders"], "주문만");
  const m = (await loadPack(path.join(users(), id))).manifest;
  expect(m.guard).toBe("finance");
  expect(m.mcp).toEqual(finance.manifest.mcp);
  expect(m.secrets).toEqual(finance.manifest.secrets);
  const b = await folder(t.c, "b");
  await attach(t, b, id);
  expect(last(t.sent, "pack")).toMatchObject({ packId: id });
  const c = await folder(t.c, "c");
  await attach(t, c, "finance");
  expect(JSON.parse(await read(c, ".gaon/packs/finance/pack.json"))).toEqual(finance.manifest);
});

test("미리 보기는 스크립트 파일을 알리고, 저장본 어디에도 비밀값이 없다. 미리 보기만 하면 아무것도 저장하지 않는다", async () => {
  const t = setup({ secrets: { get: async () => "s3cr3t-value", set: async () => {} } });
  await source(t, two(), twoFiles);
  await source(t, market(), marketFiles);
  const a = await folder(t.c, "a");
  await attach(t, a, "my-two");
  await attach(t, a, "my-mk");
  const picks = ["screen:my-mk:quote", "script:my-two:scripts/hex.sh"];
  expect((await preview(t, a, picks)).preview!.scripts).toEqual(["scripts/hex.sh"]);
  expect(await saved()).toEqual([]);
  const dir = path.join(users(), await save(t, a, picks));
  for (const rel of await readdir(dir, { recursive: true })) {
    const file = path.join(dir, rel as string);
    if ((await stat(file)).isFile()) expect(await readFile(file, "utf8")).not.toContain("s3cr3t-value");
  }
});

test("파일을 쓰다가 실패하면 반쯤 저장된 팩이 남지 않는다", async () => {
  const file = { body: Buffer.from("x"), mode: 0o644, hash: "h" };
  const files = new Map([["docs/a", file], ["docs/a/b", file]]);
  await expect(writeBundle(users(), { manifest: manifest({ id: "my-half" }), files, preview: {} as never })).rejects.toThrow();
  expect(await saved()).toEqual([]);
});
