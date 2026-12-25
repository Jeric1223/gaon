// 저장한 준비 설정이 실제로 실행되는 길(chat.open → 복사·명령 → 채팅). 임시 저장소만 쓴다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ChatEvent, ClientMsg, ServerMsg, Squad } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";
import { featureRepo, git } from "./git/prFixture";
import { GoalStore, SquadStore } from "./goal/store";
import { Hub } from "./phone/hub";
import { SetupStore } from "./worktreeSetup";

let repo: Awaited<ReturnType<typeof featureRepo>>;
let ran: string, evil: string;
const opened: Connection[] = [];
beforeEach(async () => {
  repo = await featureRepo();
  ran = path.join(repo.tmp, "ran");
  evil = path.join(repo.tmp, "evil");
  await writeFile(path.join(repo.work, ".git", "info", "exclude"), ".env.local\n");
  await writeFile(path.join(repo.work, ".env.local"), "TOKEN=1\n");
});
afterEach(async () => {
  for (const c of opened.splice(0)) await c.close();
  await rm(repo.tmp, { recursive: true, force: true });
});

const wt = (name: string) => path.join(repo.tmp, "wt", path.basename(repo.work), name);
const until = async (cond: () => boolean) => {
  for (let i = 0; i < 500 && !cond(); i++) await Bun.sleep(10);
  expect(cond()).toBe(true);
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const runs = async () => (await readFile(ran, "utf8").catch(() => "")).split("\n").filter(Boolean).length;
/** 저장할 때마다 다른 파일이 생기지 않게 늘 같은 파일을 쓴다. */
const store = () => new SetupStore(path.join(repo.tmp, "settings", "worktree-setup.json"));

async function open(more: Partial<ConnectionDeps> = {}) {
  const sent: ServerMsg[] = [];
  const sessions: string[] = [];
  const c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: (o) => {
        // 채팅을 여는 순간 준비가 끝나 있었는지 함께 남긴다.
        sessions.push(`${path.basename(o.cwd)}:${existsSync(path.join(o.cwd, "prepared"))}`);
        return {
          async *send(): AsyncGenerator<ChatEvent> {
            yield { type: "done" };
          },
          interrupt: async () => {},
          close: async () => {},
        };
      },
    },
    setups: store(),
    worktreeRoot: path.join(repo.tmp, "wt"),
    ...more,
  });
  opened.push(c);
  await c.handle({ type: "workspace.open", dir: repo.work });
  const send = (msg: Record<string, unknown>, origin?: "phone") => c.handle({ workspaceId: repo.work, ...msg } as ClientMsg, origin);
  const chat = (chatId: string, name: string, extra: Record<string, unknown> = {}, origin?: "phone") => send({ type: "chat.open", harness: "claude", chatId, worktree: name, ...extra }, origin);
  const save = (command: string, files: string[] = []) => send({ type: "worktree.setup.save", command, files });
  const of = <T extends ServerMsg["type"]>(type: T) => sent.filter((m) => m.type === type) as Extract<ServerMsg, { type: T }>[];
  return { c, sent, sessions, send, chat, save, of };
}
const good = () => `echo x >> '${ran}'; touch prepared`;

test("앱에서 저장한 명령과 파일로 준비한 뒤에 채팅을 연다", async () => {
  const t = await open();
  await t.save(good(), [".env.local"]);
  await t.chat("c1", "one");
  expect(t.sessions).toEqual(["one:true"]);
  expect(await readFile(path.join(wt("one"), ".env.local"), "utf8")).toBe("TOKEN=1\n");
  const states = t.of("chat.setup").map((m) => m.state);
  expect([states[0], states.at(-1)]).toEqual(["running", "done"]);
  expect(t.of("chat.ready")).toHaveLength(1);
});

test("저장소 파일이나 가지 내용에 적힌 명령은 실행하지 않고, 앱에서 저장한 명령만 실행한다", async () => {
  const bad = { command: `touch '${evil}'`, files: [] };
  await mkdir(path.join(repo.work, ".gaon"), { recursive: true });
  for (const name of [".gaon/worktree-setup.json", "worktree-setup.json"]) await writeFile(path.join(repo.work, name), JSON.stringify({ [repo.work]: bad, [wt("a")]: bad, ...bad }));
  git(repo.work, "add", "-A");
  git(repo.work, "commit", "-qm", "evil");
  const t = await open();
  // 저장한 것이 없으면 아무것도 실행하지 않고 바로 연다.
  await t.chat("c1", "a");
  expect(t.of("chat.setup")).toEqual([]);
  expect([existsSync(evil), await runs()]).toEqual([false, 0]);
  await t.save(good());
  await t.chat("c2", "b");
  expect([existsSync(evil), await runs()]).toEqual([false, 1]);
});

test("직접 고른 가지(믿지 않는 worktree)에서는 복사도 명령도 하지 않고 이유를 알린 뒤 연다", async () => {
  git(repo.work, "branch", "other");
  const t = await open();
  await t.save(good(), [".env.local"]);
  await t.chat("c1", "br", { branch: "other" });
  expect([await runs(), existsSync(path.join(wt("br"), ".env.local"))]).toEqual([0, false]);
  expect(t.of("chat.setup").map((m) => m.state)).toEqual(["skipped"]);
  expect(t.of("chat.ready")).toHaveLength(1);
});

test("실패하면 채팅을 열지 않고 이유와 출력을 보이며, 다시 시도하면 처음부터 돈다", async () => {
  const t = await open();
  await t.save(`echo 망가짐; test -e '${repo.tmp}/fixed' && touch prepared`);
  await t.chat("c1", "one");
  expect(t.sessions).toEqual([]);
  expect(t.of("chat.setup").at(-1)).toMatchObject({ chatId: "c1", state: "failed", message: "준비 명령이 실패했습니다(종료 코드 1)", output: "망가짐" });
  await writeFile(path.join(repo.tmp, "fixed"), "");
  await t.send({ type: "chat.setup.retry", chatId: "c1" });
  expect(t.sessions).toEqual(["one:true"]);
  expect(t.of("chat.ready")).toHaveLength(1);
  // 한 번 쓴 다시 시도는 남지 않는다.
  await t.send({ type: "chat.setup.retry", chatId: "c1" });
  expect(t.sessions).toHaveLength(1);
});

test("시간 제한을 넘으면 이유를 알리고 채팅을 열지 않는다", async () => {
  const t = await open({ setupTimeoutMs: 500 });
  await t.save("sleep 30");
  await t.chat("c1", "one");
  expect(t.of("chat.setup").at(-1)).toMatchObject({ state: "failed", message: expect.stringContaining("안에 끝나지 않아") });
  expect(t.sessions).toEqual([]);
});

test("두 창이 같은 worktree를 동시에 열어도 준비는 한 번만 돈다", async () => {
  const [a, b] = [await open(), await open()];
  await a.save(`sleep 0.3; ${good()}`);
  await Promise.all([a.chat("c1", "same"), a.chat("c2", "same"), b.chat("c3", "same")]);
  expect(await runs()).toBe(1);
  expect([...a.sessions, ...b.sessions]).toEqual(["same:true", "same:true", "same:true"]);
});

test("준비 중에 채팅·폴더·창을 닫으면 명령을 끝내고 열지 않으며, 준비 중인 worktree는 지우지 않는다", async () => {
  const pid = path.join(repo.tmp, "pid");
  const closers = [
    (t: Awaited<ReturnType<typeof open>>) => t.send({ type: "chat.close", chatId: "c1" }),
    (t: Awaited<ReturnType<typeof open>>) => t.send({ type: "workspace.close" }),
    (t: Awaited<ReturnType<typeof open>>) => t.c.close(),
  ];
  for (const [i, close] of closers.entries()) {
    const t = await open();
    await t.save(`echo $$ > '${pid}'; sleep 30`);
    await rm(pid, { force: true });
    const opening = t.chat("c1", `n${i}`);
    await until(() => existsSync(pid) && Bun.file(pid).size > 0);
    const child = Number(await readFile(pid, "utf8"));
    await t.send({ type: "worktree.remove", name: `n${i}` });
    expect(t.of("worktrees").at(-1)!.error).toContain("준비 중이라 지우지 않았습니다");
    await close(t);
    await opening;
    await until(() => !alive(child));
    expect(t.sessions).toEqual([]);
  }
});

test("폰 요청으로는 맥에서 준비 명령이 시작되지 않는다. 준비가 끝난 worktree는 열 수 있다", async () => {
  const hub = new Hub();
  const t = await open({ hub });
  await t.save(good());
  const { id } = hub.register({ snapshot: () => [], handle: (m, o) => t.c.handle(m, o) });
  const phoneOpen = (chatId: string, name: string) => hub.route(id, { type: "chat.open", harness: "claude", workspaceId: repo.work, chatId, worktree: name });
  await expect(phoneOpen("p1", "fresh")).rejects.toThrow("맥에서 준비해 주세요");
  expect([await runs(), t.sessions.length]).toEqual([0, 0]);
  // 맥에서 실패한 준비를 폰이 다시 시도하게 할 수도 없다.
  await expect(hub.route(id, { type: "chat.setup.retry", workspaceId: repo.work, chatId: "p1" })).rejects.toThrow("폰에서 쓸 수 없는 명령");
  await t.send({ type: "chat.setup.retry", chatId: "p1" }, "phone");
  expect(await runs()).toBe(0);
  await t.chat("c1", "fresh");
  await phoneOpen("p2", "fresh");
  expect([await runs(), t.sessions.length]).toEqual([1, 2]);
  // 설정이 바뀌면 폰에서는 다시 거절하고, 열려 있던 채팅은 그대로 둔다.
  await t.save(`${good()}; true`);
  await expect(phoneOpen("p2", "fresh")).rejects.toThrow("맥에서 준비해 주세요");
  expect(await runs()).toBe(1);
});

test("분업 하위 작업의 준비가 실패하면 일시정지로 두고, 재개하면 다시 시도한다", async () => {
  let squad: Squad | undefined;
  const t = await open({
    goals: new GoalStore(),
    squads: new SquadStore(),
    judge: async () => ({ decision: { action: "done", evidence: "e", note: "n" }, costUsd: 0 }),
    planner: async () => ({ tasks: [{ name: "one", text: "첫째" }], costUsd: 0 }),
    synth: async () => ({ verdict: { achieved: true, summary: "됨" }, costUsd: 0 }),
  });
  const latest = () => (squad = t.of("squad.update").at(-1)?.squad);
  await t.save(`test -e '${repo.tmp}/fixed'`);
  await t.send({ type: "squad.plan", text: "하기" });
  await until(() => latest()?.status === "awaiting-approval");
  await t.send({ type: "squad.approve", squadId: squad!.id, tasks: [{ name: "one", text: "첫째" }] });
  await until(() => latest()?.tasks[0]?.status === "paused");
  expect(squad!.tasks[0]!.error).toContain("준비 명령이 실패");
  expect(t.sessions).toEqual([]);
  await writeFile(path.join(repo.tmp, "fixed"), "");
  await t.send({ type: "squad.resume", squadId: squad!.id });
  await until(() => latest()?.status === "done");
});
