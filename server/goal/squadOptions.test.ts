// 분업을 시작할 때 정한 완료 검사 명령과 권한 방식이 모든 하위 목표에 적용되는지. 임시 저장소만 쓴다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, ClientMsg, Goal, ServerMsg, Squad } from "../../shared/protocol";
import { Connection } from "../connection";
import { git } from "../git/prFixture";
import { Hub } from "../phone/hub";
import { GoalStore, SquadStore } from "./store";

const NAMES = ["a", "b", "c", "d"];
let tmp: string, repo: string, log: string;
const opened: Connection[] = [];
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "squado-")));
  [repo, log] = [path.join(tmp, "repo"), path.join(tmp, "verified")];
  Bun.spawnSync(["mkdir", "-p", repo]);
  git(repo, "init", "-q");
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

/** 하위 작업의 첫 턴은 명령 실행 권한을 묻는다. 비서는 지시 → 권한 허용 → 완료 순서로 답한다. */
async function start(options: Record<string, unknown>, more: { hub?: Hub; tool?: unknown } = {}) {
  const sent: ServerMsg[] = [];
  const replies: boolean[] = [];
  const c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: (o) => ({
        async *send(): AsyncGenerator<ChatEvent> {
          replies.push((await o.askPermission({ tool: "Bash", input: more.tool ?? { command: "ls" } })).allow);
          yield { type: "done", costUsd: 0 };
        },
        interrupt: async () => {},
        close: async () => {},
      }),
    },
    goals: new GoalStore(),
    squads: new SquadStore(),
    judge: async (i) => ({
      decision: i.pending ? { action: "permit", allow: true, note: "n" } : i.goal.step === 0 ? { action: "instruct", text: "해", note: "n" } : { action: "done", evidence: "e", note: "n" },
      costUsd: 0,
    }),
    planner: async () => ({ tasks: NAMES.map((name) => ({ name, text: name })), costUsd: 0 }),
    synth: async () => ({ verdict: { achieved: true, summary: "됨" }, costUsd: 0 }),
    worktreeRoot: path.join(tmp, "wt"),
    ...(more.hub && { hub: more.hub }),
  });
  opened.push(c);
  await c.handle({ type: "workspace.open", dir: repo });
  await c.handle({ type: "squad.plan", workspaceId: repo, text: "네 가지" });
  const squad = (): Squad | undefined => sent.flatMap((m) => (m.type === "squad.update" ? [m.squad] : [])).at(-1);
  const goals = () => [...new Map(sent.flatMap((m) => (m.type === "goal.update" ? [[m.goal.id, m.goal] as const] : []))).values()] as Goal[];
  await until(() => squad()?.status === "awaiting-approval");
  const approve = (o: Record<string, unknown> = options, origin?: "phone") =>
    c.handle({ type: "squad.approve", squadId: squad()!.id, tasks: NAMES.map((name) => ({ name, text: name })), ...o } as ClientMsg, origin);
  return { c, sent, replies, squad, goals, approve };
}

test("완료 검사 명령과 권한 방식이 나중에 시작하는 것까지 모든 하위 목표에 적용되고, 검사는 각 worktree에서 돈다", async () => {
  const verify = `pwd >> '${log}'`;
  const t = await start({ autonomy: "auto", verify: `  ${verify}  ` });
  await t.approve();
  await until(() => t.squad()?.status === "done");
  expect(t.squad()).toMatchObject({ autonomy: "auto", verify });
  expect(t.goals().map((g) => [g.autonomy, g.verify])).toEqual(NAMES.map(() => ["auto", verify]));
  expect((await readFile(log, "utf8")).trim().split("\n").sort()).toEqual(NAMES.map((n) => path.join(tmp, "wt", "repo", n)));
  // 비서에게 맡겼으므로 사람에게 묻지 않고 허용했다.
  expect(t.replies).toEqual([true, true, true, true]);
  expect(t.sent.filter((m) => m.type === "permission.request")).toEqual([]);
});

test("정하지 않으면 권한은 사람에게 묻고 완료 검사는 없다", async () => {
  const t = await start({});
  await t.approve();
  await until(() => t.sent.filter((m) => m.type === "permission.request").length === 3);
  expect(t.goals().map((g) => [g.autonomy, g.verify])).toEqual(NAMES.slice(0, 3).map(() => ["ask-user", undefined]));
  expect(t.replies).toEqual([]);
});

test("비서에게 맡겨도 위험 명령은 사람에게 묻는다", async () => {
  const t = await start({ autonomy: "auto" }, { tool: { command: "git push --force" } });
  await t.approve();
  await until(() => t.sent.filter((m) => m.type === "permission.request").length === 3);
  expect(t.replies).toEqual([]);
});

test("완료 검사가 실패하는 하위 목표는 완료가 되지 않는다", async () => {
  const t = await start({ autonomy: "auto", verify: "echo 깨짐; false" });
  await t.approve();
  await until(() => t.goals().some((g) => g.log.filter((l) => l.action === "verify" && l.note.endsWith("실패")).length >= 2));
  expect(t.goals().some((g) => g.status === "done")).toBe(false);
  expect(t.squad()!.status).toBe("running");
  await t.c.handle({ type: "squad.stop", squadId: t.squad()!.id });
});

test.each([
  [{ autonomy: "bypass" }, "권한 방식"],
  [{ verify: 3 }, "완료 검사 명령"],
  [{ verify: "x".repeat(4001) }, "완료 검사 명령"],
  [{ verify: `touch ran\0` }, "완료 검사 명령"],
])("잘못된 값 %#은 거부하고 아무 작업도 시작하지 않는다", async (options, reason) => {
  const t = await start(options);
  await t.approve();
  expect(t.sent.filter((m) => m.type === "error").at(-1)).toMatchObject({ message: expect.stringContaining(reason) });
  expect([t.squad()!.status, t.goals().length, existsSync(path.join(tmp, "wt"))]).toEqual(["awaiting-approval", 0, false]);
});

test("폰에서는 분업을 승인하며 검사 명령을 정할 수 없다", async () => {
  const hub = new Hub();
  const t = await start({ verify: `touch '${log}'` }, { hub });
  const { id } = hub.register({ snapshot: () => [], handle: (m, o) => t.c.handle(m, o) });
  await expect(hub.route(id, { type: "squad.approve", squadId: t.squad()!.id, tasks: [{ name: "a", text: "a" }], verify: "x" })).rejects.toThrow("폰에서 쓸 수 없는 명령");
  expect([t.squad()!.status, existsSync(log)]).toEqual(["awaiting-approval", false]);
});
