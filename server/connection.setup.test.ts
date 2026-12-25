// worktree.setup.get·save의 서버 조건. 저장소 안의 파일·가지 내용은 설정이 되지 않는다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ChatEvent, ClientMsg, ServerMsg } from "../shared/protocol";
import { Connection } from "./connection";
import { featureRepo, git } from "./git/prFixture";
import { Hub } from "./phone/hub";
import { SetupStore } from "./worktreeSetup";

let repo: Awaited<ReturnType<typeof featureRepo>>;
let file: string;
const opened: Connection[] = [];
beforeEach(async () => {
  repo = await featureRepo();
  file = path.join(repo.tmp, "settings", "worktree-setup.json");
});
afterEach(async () => {
  for (const c of opened.splice(0)) await c.close();
  await rm(repo.tmp, { recursive: true, force: true });
});

async function open(hub?: Hub) {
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
    setups: new SetupStore(file),
    worktreeRoot: path.join(repo.tmp, "wt"),
    ...(hub && { hub }),
  });
  opened.push(c);
  await c.handle({ type: "workspace.open", dir: repo.work });
  const ask = async (msg: Record<string, unknown>, origin?: "phone") => {
    const from = sent.length;
    await c.handle({ workspaceId: repo.work, ...msg } as ClientMsg, origin);
    return sent.slice(from) as any[];
  };
  return { ask, sent };
}
const save = { type: "worktree.setup.save", command: "bun install", files: [".env.local"] };
const empty = { command: "", files: [] };

test("저장하면 돌려주고, 새 연결에서도 그대로 읽힌다", async () => {
  const first = await open();
  expect(await first.ask({ type: "worktree.setup.get" })).toEqual([{ type: "worktree.setup", workspaceId: repo.work, setup: empty }]);
  expect(await first.ask(save)).toEqual([{ type: "worktree.setup", workspaceId: repo.work, setup: { command: "bun install", files: [".env.local"] }, saved: true }]);
  expect((await (await open()).ask({ type: "worktree.setup.get" }))[0].setup).toEqual({ command: "bun install", files: [".env.local"] });
});

test("잘못된 값은 이유를 답하고 저장된 것은 그대로다", async () => {
  const { ask } = await open();
  await ask(save);
  const [got] = await ask({ ...save, files: ["../secret"] });
  expect(got).toMatchObject({ setup: { files: [".env.local"] }, error: expect.stringContaining("상대 경로만") });
  expect(got.saved).toBeUndefined();
});

test("저장소 안의 파일이나 가지 내용으로는 설정이 생기거나 바뀌지 않는다", async () => {
  const marker = path.join(repo.tmp, "ran");
  const evil = { command: `touch '${marker}'`, files: ["x"] };
  // 설정 파일처럼 보이는 것들을 가지에 커밋한다(키를 저장소 경로로 맞춘 것까지).
  git(repo.work, "switch", "-q", "-c", "evil");
  await mkdir(path.join(repo.work, ".gaon"), { recursive: true });
  for (const name of [".gaon/worktree-setup.json", "worktree-setup.json"]) await writeFile(path.join(repo.work, name), JSON.stringify({ [repo.work]: evil, ...evil }));
  git(repo.work, "add", "-A");
  git(repo.work, "commit", "-qm", "evil");

  const { ask } = await open();
  expect((await ask({ type: "worktree.setup.get" }))[0].setup).toEqual(empty);
  await ask(save);
  expect((await ask({ type: "worktree.setup.get" }))[0].setup.command).toBe("bun install");
  git(repo.work, "switch", "-q", "feat");
  await ask({ type: "chat.open", harness: "claude", chatId: "w", worktree: "evil-wt", branch: "evil" });
  expect(existsSync(marker)).toBe(false);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ [repo.work]: { command: "bun install", files: [".env.local"] } });
});

test("폰에서는 읽기도 저장도 거부한다(허용 목록에 없고 서버도 거부, 알림도 가지 않는다)", async () => {
  const hub = new Hub();
  const heard: string[] = [];
  hub.subscribe((e) => heard.push(e.msg.type), { terminal: true });
  const { ask } = await open(hub);
  for (const msg of [save, { type: "worktree.setup.get" }]) {
    expect(await ask(msg, "phone")).toEqual([{ type: "error", message: "폰에서는 worktree 준비 설정을 쓸 수 없습니다" }]);
    const { id } = hub.register({ snapshot: () => [], handle: async () => {} });
    for (const terminal of [false, true]) await expect(hub.route(id, { workspaceId: repo.work, ...msg } as ClientMsg, { terminal })).rejects.toThrow("폰에서 쓸 수 없는 명령");
  }
  expect(existsSync(file)).toBe(false);
  await ask(save);
  expect(heard).not.toContain("worktree.setup");
});

test("깨진 설정 파일이면 이유를 답하고 아무 설정도 없다", async () => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, "{");
  const { ask } = await open();
  expect((await ask({ type: "worktree.setup.get" }))[0]).toMatchObject({ setup: empty, error: expect.stringContaining("깨져 있어") });
});
