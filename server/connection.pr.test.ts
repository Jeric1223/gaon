// git.prDraft·git.prCreate·git.ciLog의 서버 조건. gh는 가짜다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import type { ClientMsg, ServerMsg } from "../shared/protocol";
import { Connection } from "./connection";
import type { GhRun } from "./git/gh";
import { fakeGh, featureRepo, URL } from "./git/prFixture";
import { Hub } from "./phone/hub";

let repo: Awaited<ReturnType<typeof featureRepo>>;
const opened: Connection[] = [];
beforeEach(async () => void (repo = await featureRepo()));
afterEach(async () => {
  for (const c of opened.splice(0)) await c.close();
  await rm(repo.tmp, { recursive: true, force: true });
});

async function open(gh: GhRun) {
  const sent: ServerMsg[] = [];
  const c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    startGateway: async () => {
      throw new Error("unused");
    },
    harness: { list: () => [], open: () => { throw new Error("unused"); } },
    gh,
  });
  opened.push(c);
  await c.handle({ type: "workspace.open", dir: repo.work });
  const ask = async (msg: Record<string, unknown>, origin?: "phone") => {
    const from = sent.length;
    await c.handle({ workspaceId: repo.work, ...msg } as ClientMsg, origin);
    return sent.slice(from);
  };
  return { ask };
}
const create = { type: "git.prCreate", branch: "feat", base: "main", title: "t", body: "b" };

test("초안을 받는 것만으로는 만들지 않고, git.prCreate가 와야 만든 뒤 PR을 다시 읽는다", async () => {
  const fake = fakeGh();
  const { ask } = await open(fake.gh);
  expect((await ask({ type: "git.prDraft" }))[0]).toMatchObject({ type: "git.prDraft", draft: { branch: "feat", base: "main", ai: false } });
  expect(fake.creates()).toEqual([]);
  const got = await ask({ ...create, draft: true });
  expect(got[0]).toEqual({ type: "git.prCreate", workspaceId: repo.work, url: URL });
  expect(got[1]).toMatchObject({ type: "git.pr" });
  expect(fake.creates()[0]!.args).toContain("--draft");
});

test("형식이 아닌 값은 거부한다", async () => {
  const fake = fakeGh();
  const { ask } = await open(fake.gh);
  for (const patch of [{ branch: 1 }, { base: null }, { title: ["t"] }, { body: {} }, { draft: "yes" }]) expect((await ask({ ...create, ...patch }))[0]).toMatchObject({ type: "error" });
  expect(fake.calls).toEqual([]);
});

test("만드는 중에 또 누르면 두 번 만들지 않는다", async () => {
  const fake = fakeGh();
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const slow: GhRun = async (args, cwd, input) => (args[1] === "create" && (await gate), fake.gh(args, cwd, input));
  const { ask } = await open(slow);
  const first = ask(create);
  await Bun.sleep(10);
  const second = await ask(create);
  expect(second).toContainEqual({ type: "error", message: "PR을 만드는 중입니다" });
  release();
  await first;
  expect(fake.creates()).toHaveLength(1);
});

test("폰에서는 초안·만들기·CI 로그를 쓸 수 없다(허용 목록에도 없고 서버도 거부한다)", async () => {
  const fake = fakeGh();
  const { ask } = await open(fake.gh);
  const hub = new Hub();
  const { id } = hub.register({ snapshot: () => [], handle: async () => {} });
  for (const msg of [{ type: "git.prDraft" }, create, { type: "git.ciLog" }]) {
    expect(await ask(msg, "phone")).toEqual([{ type: "error", message: expect.stringContaining("폰에서는") }]);
    for (const terminal of [false, true]) await expect(hub.route(id, { workspaceId: repo.work, ...msg } as ClientMsg, { terminal })).rejects.toThrow("폰에서 쓸 수 없는 명령");
  }
  expect(fake.calls).toEqual([]);
});

test("리뷰 코멘트를 읽어 돌려주고, 읽지 못하면 이유를 답한다", async () => {
  const fake = fakeGh((a) => (a[0] === "api" ? "[]" : JSON.stringify({ number: 7, reviews: [], comments: [{ author: { login: "c" }, body: "안녕" }] })));
  const { ask } = await open(fake.gh);
  expect(await ask({ type: "git.prComments" })).toEqual([{ type: "git.prComments", workspaceId: repo.work, result: { number: 7, comments: [{ id: 0, kind: "comment", author: "c", body: "안녕" }] } }]);
  const broken = await open(fakeGh(() => new Error("no pull requests found")).gh);
  expect((await broken.ask({ type: "git.prComments" }))[0]).toMatchObject({ type: "git.prComments", error: expect.stringContaining("리뷰 코멘트를 읽지 못했습니다") });
});

test("폰에서는 리뷰 코멘트를 읽을 수 없다(허용 목록에도 없고 서버도 거부한다)", async () => {
  const fake = fakeGh();
  const { ask } = await open(fake.gh);
  const hub = new Hub();
  const { id } = hub.register({ snapshot: () => [], handle: async () => {} });
  expect(await ask({ type: "git.prComments" }, "phone")).toEqual([{ type: "error", message: "폰에서는 리뷰 코멘트를 읽을 수 없습니다" }]);
  for (const terminal of [false, true]) await expect(hub.route(id, { type: "git.prComments", workspaceId: repo.work }, { terminal })).rejects.toThrow("폰에서 쓸 수 없는 명령");
  expect(fake.calls).toEqual([]);
});
