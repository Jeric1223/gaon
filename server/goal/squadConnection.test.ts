import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, ServerMsg, Squad } from "../../shared/protocol";
import { Connection, type ConnectionDeps } from "../connection";
import { GoalStore, SquadStore } from "./store";

let tmp: string;
let repo: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "squadc-")));
  repo = path.join(tmp, "repo");
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: repo });
  Bun.spawnSync(["mkdir", "-p", repo]);
  git("init", "-q");
  await writeFile(path.join(repo, "a.txt"), "a\n");
  git("add", ".");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 1000 && !cond(); i++) await Bun.sleep(2);
  expect(cond()).toBe(true);
};

function setup() {
  const sent: ServerMsg[] = [];
  const cwds: string[] = [];
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }],
      open: (o) => {
        cwds.push(o.cwd);
        return {
          async *send(): AsyncGenerator<ChatEvent> {
            yield { type: "text", text: "했습니다" };
            yield { type: "done", costUsd: 0.25 };
          },
          interrupt: async () => {},
          close: async () => {},
        };
      },
    },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    goals: new GoalStore(),
    squads: new SquadStore(),
    // 첫 판단은 지시, 그다음은 완료.
    judge: async (i) => ({ decision: i.goal.step === 0 ? { action: "instruct", text: "해", note: "n" } : { action: "done", evidence: "e", note: "n" }, costUsd: 0.1 }),
    planner: async () => ({ tasks: [{ name: "one", text: "첫째" }, { name: "two", text: "둘째" }], costUsd: 0.2 }),
    synth: async () => ({ verdict: { achieved: true, summary: "둘 다 됨" }, costUsd: 0.3 }),
    chatDir: path.join(tmp, "chats"),
    worktreeRoot: path.join(tmp, "wt"),
  };
  const c = new Connection((m) => sent.push(m), deps);
  const squad = (): Squad | undefined => sent.flatMap((m) => (m.type === "squad.update" ? [m.squad] : [])).at(-1);
  const error = () => sent.filter((m) => m.type === "error").at(-1);
  return { c, sent, cwds, squad, error };
}

test("나누기 → 승인 → 하위 작업마다 worktree 채팅에서 목표가 돌고 → 종합 판단으로 끝난다", async () => {
  const t = setup();
  await t.c.handle({ type: "workspace.open", dir: repo });
  await t.c.handle({ type: "squad.plan", workspaceId: repo, text: "두 가지 하기", maxUsd: 2 });
  await until(() => t.squad()?.status === "awaiting-approval");
  // 승인 전에는 채팅을 열지 않는다.
  expect(t.cwds).toEqual([]);
  const id = t.squad()!.id;
  await t.c.handle({ type: "squad.approve", squadId: id, tasks: t.squad()!.tasks.map(({ name, text }) => ({ name, text })) });
  await until(() => t.squad()?.status === "done");
  expect(t.squad()).toMatchObject({ verdict: "둘 다 됨", tasks: [{ name: "one", status: "done" }, { name: "two", status: "done" }] });
  // 하위 작업마다 자기 worktree에서 돌았다.
  expect(t.cwds.sort()).toEqual([path.join(tmp, "wt", "repo", "one"), path.join(tmp, "wt", "repo", "two")]);
  const ready = t.sent.filter((m) => m.type === "chat.ready") as Extract<ServerMsg, { type: "chat.ready" }>[];
  expect(ready.map((m) => m.worktree?.branch).sort()).toEqual(["gaon/one", "gaon/two"]);
  // 하위 목표에는 비용 상한이 나뉘어 들어갔다.
  const goals = t.sent.flatMap((m) => (m.type === "goal.update" ? [m.goal] : []));
  // 전체 $2에서 나누는 데 쓴 $0.2를 뺀 뒤 둘로 나눈다.
  expect(new Set(goals.map((g) => g.maxUsd))).toEqual(new Set([0.9]));
  await t.c.handle({ type: "squad.list", workspaceId: repo });
  expect(t.sent.at(-1)).toMatchObject({ type: "squad.list", squads: [{ id, status: "done" }] });
});

test("일반 채팅·git이 아닌 폴더에서는 나누지 않는다", async () => {
  const t = setup();
  const chatDir = path.join(tmp, "chats");
  await t.c.handle({ type: "workspace.open", dir: chatDir, chat: true });
  await t.c.handle({ type: "squad.plan", workspaceId: chatDir, text: "x" });
  expect(t.error()).toMatchObject({ message: expect.stringContaining("일반 채팅") });
  const plain = path.join(tmp, "plain");
  Bun.spawnSync(["mkdir", "-p", plain]);
  await t.c.handle({ type: "workspace.open", dir: plain });
  await t.c.handle({ type: "squad.plan", workspaceId: plain, text: "x" });
  expect(t.error()).toMatchObject({ message: expect.stringContaining("git 저장소") });
  expect(t.squad()).toBeUndefined();
});
