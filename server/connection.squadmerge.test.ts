// 분업의 비교·합치기를 서버 메시지로. 합치는 길은 squad.merge 하나뿐이다. 임시 저장소만 쓴다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, ClientMsg, ServerMsg, Squad, SquadCompare } from "../shared/protocol";
import { Connection } from "./connection";
import { GoalStore, SquadStore } from "./goal/store";
import { Hub } from "./phone/hub";

const git = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });

let tmp: string, repo: string;
const opened: Connection[] = [];
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "squadmc-")));
  repo = path.join(tmp, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  git(repo, "config", "user.name", "t");
  git(repo, "config", "user.email", "t@t");
  await writeFile(path.join(repo, "a.txt"), "a\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
});
afterEach(async () => {
  for (const c of opened.splice(0)) await c.close();
  await rm(tmp, { recursive: true, force: true });
});

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 1000 && !cond(); i++) await Bun.sleep(5);
  expect(cond()).toBe(true);
};
const head = () => git(repo, "rev-parse", "HEAD").trim();

/** 다시 부르면 같은 저장 파일로 새 창(재시작). 작업 채팅은 자기 폴더에 <이름>.txt를 쓴다. */
async function open(more: { hub?: Hub; send?: (cwd: string, text: string) => Promise<void> } = {}) {
  const sent: ServerMsg[] = [];
  const c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: (o) => ({
        async *send(text: string): AsyncGenerator<ChatEvent> {
          await (more.send ?? (async (cwd) => writeFile(path.join(cwd, `${path.basename(cwd)}.txt`), "made\n")))(o.cwd, text);
          yield { type: "done", costUsd: 0 };
        },
        interrupt: async () => {},
        close: async () => {},
      }),
    },
    goals: new GoalStore(path.join(tmp, "goals.json")),
    squads: new SquadStore(path.join(tmp, "squads.json")),
    judge: async (i) => ({ decision: i.goal.step === 0 ? { action: "instruct", text: "해", note: "n" } : { action: "done", evidence: "e", note: "n" }, costUsd: 0 }),
    planner: async () => ({ tasks: [{ name: "one", text: "첫째" }, { name: "two", text: "둘째" }], costUsd: 0 }),
    synth: async () => ({ verdict: { achieved: true, summary: "됨" }, costUsd: 0 }),
    worktreeRoot: path.join(tmp, "wt"),
    ...(more.hub && { hub: more.hub }),
  });
  opened.push(c);
  await c.handle({ type: "workspace.open", dir: repo });
  const squad = (): Squad | undefined => sent.flatMap((m) => (m.type === "squad.update" ? [m.squad] : m.type === "squad.list" ? m.squads : [])).at(-1);
  const send = (msg: Record<string, unknown>, origin?: "phone") => c.handle({ workspaceId: repo, ...msg } as ClientMsg, origin);
  const answers = () => sent.filter((m) => m.type === "squad.compare") as Extract<ServerMsg, { type: "squad.compare" }>[];
  const plan = async () => {
    await send({ type: "squad.plan", text: "두 가지" });
    await until(() => squad()?.status === "awaiting-approval");
  };
  const approve = (names = ["one", "two"]) => send({ type: "squad.approve", squadId: squad()!.id, autonomy: "auto", tasks: names.map((name) => ({ name, text: name })) });
  const ids = (i = 0) => ({ squadId: squad()!.id, taskId: squad()!.tasks[i]!.id });
  const compare = async (i = 0) => {
    await send({ type: "squad.compare", ...ids(i) });
    return answers().at(-1)!.view!;
  };
  const merge = (view: SquadCompare, i = 0, origin?: "phone") => send({ type: "squad.merge", ...ids(i), seen: { into: view.into, head: view.head, tip: view.tip, tree: view.tree } }, origin);
  const errors = () => sent.flatMap((m) => (m.type === "error" ? [m.message] : []));
  return { c, sent, squad, send, answers, plan, approve, ids, compare, merge, errors };
}
async function finished(more: Parameters<typeof open>[0] = {}) {
  const t = await open(more);
  await t.plan();
  await t.approve();
  await until(() => t.squad()?.status === "done");
  return t;
}

test("권한이 auto여도, 분업이 끝나도, 다시 켜도, 비교를 봐도 합치지 않는다", async () => {
  const before = head();
  const t = await finished();
  expect((await t.compare()).files.map((f) => f.path)).toEqual(["one.txt"]);
  await t.c.close();
  const again = await open();
  await again.send({ type: "squad.list" });
  expect(again.squad()!.status).toBe("done");
  await again.compare(1);
  await Bun.sleep(100);
  expect([head(), git(repo, "status", "--porcelain")]).toEqual([before, ""]);
});

test("누르면 하나만 합치고 표시하며, 다시 켜도 합쳤다고 알고 또 합치지 않는다", async () => {
  const t = await finished();
  await t.merge(await t.compare());
  expect(t.answers().at(-1)).toMatchObject({ notice: "main에 합쳤습니다" });
  const merged = head();
  expect(await readFile(path.join(repo, "one.txt"), "utf8")).toBe("made\n");
  expect(git(repo, "ls-files").split("\n")).not.toContain("two.txt");
  expect(t.squad()!.tasks.map((x) => x.merged?.commit)).toEqual([merged, undefined]);
  await t.c.close();

  const again = await open();
  await again.send({ type: "squad.list" });
  expect(again.squad()!.tasks[0]!.merged).toMatchObject({ into: "main", commit: merged });
  await again.merge(await again.compare());
  expect(again.answers().at(-1)!.error).toContain("이미 main에 합쳤습니다");
  expect(head()).toBe(merged);
});

test("겹쳐 온 합치기는 한 번만 실행한다", async () => {
  const t = await finished();
  const view = await t.compare();
  const before = head();
  await Promise.all([t.merge(view), t.merge(view), t.merge(view)]);
  expect(git(repo, "rev-list", "--count", "--merges", `${before}..HEAD`).trim()).toBe("1");
  expect(t.answers().slice(-3).filter((a) => a.notice)).toHaveLength(1);
});

test("합치는 동안에는 겹친 합치기와 그 폴더들의 채팅 전송을 거절한다", async () => {
  const t = await finished();
  const view = await t.compare();
  const before = head();
  const started = path.join(tmp, "hook-started");
  const go = path.join(tmp, "hook-go");
  const hook = path.join(repo, ".git", "hooks", "pre-merge-commit");
  await writeFile(hook, `#!/bin/sh\ntouch '${started}'\nwhile [ -f '${started}' ] && [ ! -f '${go}' ]; do sleep 0.05; done\n`);
  await chmod(hook, 0o755);
  await t.send({ type: "chat.open", harness: "claude", chatId: "here" });
  const first = t.merge(view);
  await until(() => existsSync(started));
  await t.merge(view, 1);
  expect(t.answers().at(-1)!.error).toBe("이 폴더의 파일을 바꾸는 중입니다. 잠시 뒤에 다시 눌러 주세요");
  for (const chatId of ["here", `sq-${t.squad()!.id.slice(0, 6)}-one`]) {
    await t.send({ type: "chat.send", chatId, text: "지금" });
    expect(t.sent.at(-1)).toMatchObject({ type: "chat.event", chatId, event: { type: "error", message: "이 폴더의 파일을 바꾸는 중입니다. 끝난 뒤에 다시 보내 주세요." } });
  }
  expect(head()).toBe(before);
  await writeFile(go, "");
  await first;
  expect(t.answers().at(-1)).toMatchObject({ notice: "main에 합쳤습니다" });
});

test("폰에서는 서버에서도 비교와 합치기를 거부한다", async () => {
  const hub = new Hub();
  const t = await finished({ hub });
  const view = await t.compare();
  const before = head();
  const { id } = hub.register({ snapshot: () => [], handle: (m, o) => t.c.handle(m, o) });
  const msg = { type: "squad.merge", ...t.ids(), seen: { into: view.into, head: view.head, tip: view.tip, tree: view.tree } } as const;
  await expect(hub.route(id, msg)).rejects.toThrow("폰에서 쓸 수 없는 명령");
  await expect(hub.route(id, msg, { terminal: true })).rejects.toThrow("폰에서 쓸 수 없는 명령");
  await t.merge(view, 0, "phone");
  await t.send({ type: "squad.compare", ...t.ids() }, "phone");
  expect(t.errors().slice(-2)).toEqual(["분업 비교·합치기는 맥에서만 할 수 있습니다", "분업 비교·합치기는 맥에서만 할 수 있습니다"]);
  expect(head()).toBe(before);
});

test.each([
  ["현재 폴더의", undefined],
  ["하위 작업의", "one"],
])("%s 채팅이 응답 중이면 거부한다", async (_, worktree) => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const t = await finished({
    send: async (cwd, text) => {
      if (text.includes("기다려")) return held;
      await writeFile(path.join(cwd, `${path.basename(cwd)}.txt`), "made\n");
    },
  });
  const view = await t.compare();
  const chatId = worktree ? `sq-${t.squad()!.id.slice(0, 6)}-${worktree}` : "busy";
  if (!worktree) await t.send({ type: "chat.open", harness: "claude", chatId });
  const turn = t.send({ type: "chat.send", chatId, text: "기다려" });
  const before = head();
  await t.merge(view);
  expect(t.answers().at(-1)!.error).toContain("응답 중");
  expect(head()).toBe(before);
  release();
  await turn;
  await t.merge(view);
  expect(head()).not.toBe(before);
});

test("끝나지 않은 분업은 비교도 합치기도 거부한다", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const t = await open({ send: () => held });
  await t.plan();
  await t.approve();
  await until(() => t.squad()?.status === "running");
  await t.send({ type: "squad.compare", ...t.ids() });
  expect(t.errors().at(-1)).toBe("분업이 끝난 뒤에 비교하고 합칠 수 있습니다");
  await t.send({ type: "squad.stop", squadId: t.squad()!.id });
  release();
  // 멈춤의 저장이 끝난 뒤에 정리한다. 늦은 저장이 지운 임시 폴더를 다시 만들지 않게.
  await until(() => t.squad()!.tasks.every((x) => x.status === "stopped"));
  await Bun.sleep(100);
});

test("합치기가 실패하면 하위 가지에 커밋이 남았다고 알리고, 고친 뒤 다시 합칠 수 있다", async () => {
  const t = await finished();
  const hook = path.join(repo, ".git", "hooks", "pre-merge-commit");
  await writeFile(hook, "#!/bin/sh\nexit 1\n");
  await chmod(hook, 0o755);
  const before = head();
  await t.merge(await t.compare());
  const failed = t.answers().at(-1)!;
  expect(failed.error).toContain("원래 상태로 되돌렸습니다");
  expect(failed.error).toContain("gaon/one에 커밋해 두었고");
  expect([head(), git(repo, "status", "--porcelain")]).toEqual([before, ""]);
  expect(git(repo, "log", "-1", "--format=%s", "gaon/one").trim()).toBe("분업: one");
  expect(failed.view!.files.map((f) => [f.path, !!f.uncommitted])).toEqual([["one.txt", false]]);
  await rm(hook);
  await t.merge(failed.view!);
  expect(await readFile(path.join(repo, "one.txt"), "utf8")).toBe("made\n");
});

test("남아 있는 gaon/<이름> 가지와 겹치는 이름은 승인에서 거부하고 가지를 지우지 않는다", async () => {
  git(repo, "branch", "gaon/two");
  const t = await open();
  await t.plan();
  await t.approve();
  expect(t.errors().at(-1)).toContain("남아 있는 가지 gaon/two와 겹칩니다");
  expect([t.squad()!.status, git(repo, "branch", "--list", "gaon/*").trim()]).toEqual(["awaiting-approval", "gaon/two"]);
});
