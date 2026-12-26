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

test("직접 고른 가지(믿지 않는 worktree)에서는 복사도 명령도 하지 않고 먼저 묻는다. 거절하면 실행 없이 연다", async () => {
  git(repo.work, "branch", "other");
  const t = await open();
  await t.save(good(), [".env.local"]);
  await t.chat("c1", "br", { branch: "other" });
  const [ask] = t.of("chat.setup");
  expect(ask).toMatchObject({ state: "ask", ask: { command: good(), files: [".env.local"], branch: "other", commit: git(repo.work, "rev-parse", "other") } });
  expect([await runs(), existsSync(path.join(wt("br"), ".env.local")), t.sessions.length]).toEqual([0, false, 0]);
  await t.send({ type: "chat.setup.answer", chatId: "c1", id: ask!.ask!.id, allow: false });
  expect([await runs(), existsSync(path.join(wt("br"), ".env.local"))]).toEqual([0, false]);
  expect(t.of("chat.setup").map((m) => m.state)).toEqual(["ask", "skipped"]);
  expect(t.of("chat.ready")).toHaveLength(1);
  // 거절한 뒤 늦게 온 승인은 버린다.
  await t.send({ type: "chat.setup.answer", chatId: "c1", id: ask!.ask!.id, allow: true });
  expect([await runs(), t.sessions.length]).toEqual([0, 1]);
});

/** 직접 고른 가지 "other"의 채팅 c1을 열어 물음까지 간 상태. */
async function asked(more: Partial<ConnectionDeps> = {}) {
  git(repo.work, "branch", "other");
  const t = await open(more);
  await t.save(good(), [".env.local"]);
  await t.chat("c1", "br", { branch: "other" });
  const last = () => t.of("chat.setup").filter((m) => m.state === "ask").at(-1)!;
  const answer = (id = last().ask!.id, allow = true, origin?: "phone") => t.send({ type: "chat.setup.answer", chatId: "c1", id, allow }, origin);
  const nothing = async () => expect([await runs(), existsSync(path.join(wt("br"), ".env.local")), t.sessions.length]).toEqual([0, false, 0]);
  return { ...t, last, answer, nothing };
}

test("승인하면 보여 준 명령을 한 번만 실행하고 연다. 준비가 끝난 worktree는 다시 묻지 않는다", async () => {
  const t = await asked();
  const id = t.last().ask!.id;
  await Promise.all([t.answer(id), t.answer(id)]);
  await t.answer(id);
  expect([await runs(), t.sessions]).toEqual([1, ["br:true"]]);
  expect(await readFile(path.join(wt("br"), ".env.local"), "utf8")).toBe("TOKEN=1\n");
  await t.chat("c2", "br");
  expect([await runs(), t.of("chat.setup").filter((m) => m.state === "ask").length, t.sessions.length]).toEqual([1, 1, 2]);
});

test("겹쳐 온 답은 처음 것만 받는다(승인 직후의 거절이 진행 중인 준비를 뒤집지 않는다)", async () => {
  const t = await asked();
  const id = t.last().ask!.id;
  await Promise.all([t.answer(id, true), t.answer(id, false)]);
  expect([await runs(), t.sessions]).toEqual([1, ["br:true"]]);
  expect(t.of("chat.setup").map((m) => m.state)).not.toContain("skipped");
});

test("물음과 다른 id나 allow가 참이 아닌 답으로는 실행하지 않는다", async () => {
  const t = await asked();
  await t.answer("0".repeat(64));
  await t.send({ type: "chat.setup.answer", chatId: "c1", id: t.last().ask!.id, allow: "yes" });
  await t.send({ type: "chat.setup.answer", chatId: "other-chat", id: t.last().ask!.id, allow: true });
  await t.nothing();
});

test.each([
  ["저장한 명령이", async (t: Awaited<ReturnType<typeof asked>>) => t.save(`${good()}; true`, [".env.local"])],
  ["저장한 파일 목록이", async (t: Awaited<ReturnType<typeof asked>>) => t.save(good(), [])],
  ["가지의 커밋이", async () => void git(wt("br"), "commit", "-q", "--allow-empty", "-m", "moved")],
])("물은 뒤 %s 바뀌면 실행하지 않고 다시 묻고, 새 물음을 승인해야 실행한다", async (_, change) => {
  const t = await asked();
  const before = t.last().ask!;
  await change(t);
  await t.answer(before.id);
  await t.nothing();
  const after = t.last();
  expect(after.ask!.id).not.toBe(before.id);
  expect(after.message).toContain("바뀌었습니다");
  await t.answer(before.id);
  await t.nothing();
  await t.answer(after.ask!.id);
  expect([await runs(), t.sessions.length]).toEqual([1, 1]);
});

test.each([
  ["채팅을", (t: Awaited<ReturnType<typeof asked>>) => t.send({ type: "chat.close", chatId: "c1" })],
  ["폴더를", (t: Awaited<ReturnType<typeof asked>>) => t.send({ type: "workspace.close" })],
  ["창을", (t: Awaited<ReturnType<typeof asked>>) => t.c.close()],
])("답하지 않고 %s 닫으면 복사도 실행도 없고, 늦은 승인은 버린다", async (_, close) => {
  const t = await asked();
  const id = t.last().ask!.id;
  await close(t);
  await t.answer(id);
  await t.nothing();
});

test("폰에서는 승인할 수도, 묻는 worktree를 열 수도 없다", async () => {
  const hub = new Hub();
  const t = await asked({ hub });
  const { id } = hub.register({ snapshot: () => [], handle: (m, o) => t.c.handle(m, o) });
  const msg = { type: "chat.setup.answer", workspaceId: repo.work, chatId: "c1", id: t.last().ask!.id, allow: true } as const;
  await expect(hub.route(id, msg)).rejects.toThrow("폰에서 쓸 수 없는 명령");
  await expect(hub.route(id, msg, { terminal: true })).rejects.toThrow("폰에서 쓸 수 없는 명령");
  // hub의 허용 목록을 지나쳤다고 쳐도 서버가 거부한다.
  await t.answer(undefined, true, "phone");
  expect(t.of("error").at(-1)!.message).toBe("worktree 준비는 맥에서 승인해 주세요");
  await expect(hub.route(id, { type: "chat.open", harness: "claude", workspaceId: repo.work, chatId: "p1", worktree: "br" })).rejects.toThrow("맥에서 준비해 주세요");
  await t.nothing();
});

test("승인한 준비가 실패한 뒤의 다시 시도는 또 묻는다", async () => {
  git(repo.work, "branch", "other");
  const t = await open();
  await t.save("false");
  await t.chat("c1", "br", { branch: "other" });
  const asks = () => t.of("chat.setup").filter((m) => m.state === "ask");
  await t.send({ type: "chat.setup.answer", chatId: "c1", id: asks()[0]!.ask!.id, allow: true });
  expect(t.of("chat.setup").at(-1)!.state).toBe("failed");
  await t.send({ type: "chat.setup.retry", chatId: "c1" });
  expect([asks().length, t.of("chat.setup").at(-1)!.state, t.sessions.length]).toEqual([2, "ask", 0]);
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

const squadDeps = (more: Partial<ConnectionDeps> = {}): Partial<ConnectionDeps> => ({
  goals: new GoalStore(),
  squads: new SquadStore(),
  judge: async () => ({ decision: { action: "done", evidence: "e", note: "n" }, costUsd: 0 }),
  planner: async () => ({ tasks: [{ name: "one", text: "첫째" }], costUsd: 0 }),
  synth: async () => ({ verdict: { achieved: true, summary: "됨" }, costUsd: 0 }),
  ...more,
});

test("분업 하위 작업이 직접 고른 가지(남아 있던 gaon/이름)면 일시정지로 묻고, 승인한 뒤 재개하면 그 채팅에서 돈다", async () => {
  const t = await open(squadDeps());
  // 남아 있던 가지는 승인에서 거부한다. 승인한 뒤 시작하기 전에 생긴 경우를 만든다.
  let made = false;
  t.sent.push = (...items: ServerMsg[]) => {
    for (const m of items) if (!made && m.type === "squad.update" && m.squad.status === "running") (made = true), git(repo.work, "branch", "gaon/one");
    return Array.prototype.push.apply(t.sent, items);
  };
  const task = () => t.of("squad.update").at(-1)?.squad.tasks[0];
  await t.save(good());
  await t.send({ type: "squad.plan", text: "하기" });
  await until(() => t.of("squad.update").at(-1)?.squad.status === "awaiting-approval");
  const squadId = t.of("squad.update").at(-1)!.squad.id;
  await t.send({ type: "squad.approve", squadId, tasks: [{ name: "one", text: "첫째" }] });
  await until(() => task()?.status === "paused");
  expect([await runs(), t.sessions.length]).toEqual([0, 0]);
  const ask = t.of("chat.setup").at(-1)!;
  await t.send({ type: "chat.setup.answer", chatId: ask.chatId, id: ask.ask!.id, allow: true });
  await t.send({ type: "squad.resume", squadId });
  await until(() => t.of("squad.update").at(-1)!.squad.status === "done");
  expect([await runs(), t.sessions.length]).toEqual([1, 1]);
});
