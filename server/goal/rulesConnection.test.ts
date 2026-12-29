// "나를 배우는 비서"를 Connection까지 붙여 본다. 모델은 부르지 않는다(가짜 하네스·비서).
import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, Goal, GoalStart, ServerMsg } from "../../shared/protocol";
import { Connection, type ConnectionDeps } from "../connection";
import type { PermissionReply } from "../harness/manager";
import { phoneCommand } from "../phone/command";
import type { Decision, JudgeInput } from "./judge";
import { RuleStore } from "./rules";
import { GoalStore } from "./store";

let tmp: string;
let repo: string;
let file: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "rules-")));
  repo = path.join(tmp, "repo");
  file = path.join(tmp, "goal-rules.json");
  await mkdir(path.join(repo, "src"), { recursive: true });
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 1500 && !cond(); i++) await Bun.sleep(2);
  expect(cond()).toBe(true);
};

type Req = { tool: string; server?: string; input?: unknown };
type Card = Extract<ServerMsg, { type: "permission.request" }>;
const bash = (command: string): Req => ({ tool: "Bash", input: { command } });
const edit = (file_path: string): Req => ({ tool: "Edit", input: { file_path } });
const go: Decision = { action: "instruct", text: "해", note: "n" };

/** 작업 턴은 끝나지 않고, 테스트가 ask로 그 턴의 권한 요청을 낸다. 같은 file을 쓰면 규칙이 남는다. */
function setup(decisions: Decision[] = [go], o: { extra?: Partial<ConnectionDeps>; judgeCost?: number } = {}) {
  const sent: ServerMsg[] = [];
  const inputs: JudgeInput[] = [];
  let asker: ((req: Req) => Promise<PermissionReply>) | undefined;
  const releases: Array<() => void> = [];
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => [{ id: "claude", label: "claude", installed: true, loginCommand: "", installHint: "" }],
      open: (options) => ({
        async *send(): AsyncGenerator<ChatEvent> {
          asker = options.askPermission;
          await new Promise<void>((r) => releases.push(r));
          yield { type: "done", sessionId: "s", costUsd: 0 };
        },
        configure: () => {},
        options: async () => ({ models: [{ id: "opus", label: "Opus", efforts: [] }, { id: "sonnet", label: "Sonnet", efforts: [] }], permissionModes: ["default" as const] }),
        interrupt: async () => releases.splice(0).forEach((r) => r()),
        close: async () => releases.splice(0).forEach((r) => r()),
      }),
    },
    history: { list: async () => [], has: async () => false, read: async () => null },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    goals: new GoalStore(),
    rules: new RuleStore(file),
    judge: async (i) => {
      inputs.push(structuredClone(i));
      if (i.pending) return { decision: { action: "permit", allow: true, note: "n" }, costUsd: 0 };
      const decision = decisions.shift();
      if (!decision) await new Promise(() => {});
      return { decision, costUsd: o.judgeCost ?? 0 };
    },
    chatDir: path.join(tmp, "chats"),
    worktreeRoot: path.join(tmp, "wt"),
    ...o.extra,
  };
  const c = new Connection((m) => sent.push(m), deps);
  const goal = (): Goal => sent.flatMap((m) => (m.type === "goal.update" ? [m.goal] : [])).at(-1)!;
  const cards = () => sent.filter((m): m is Card => m.type === "permission.request");
  const start = async (over: Partial<GoalStart> = {}, chat: { worktree?: string; branch?: string } = {}) => {
    await c.handle({ type: "workspace.open", dir: repo });
    await c.handle({ type: "chat.open", harness: "claude", workspaceId: repo, chatId: "main", ...chat });
    await c.handle({ type: "goal.start", workspaceId: repo, chatId: "main", text: "목표", ...over });
    await until(() => asker !== undefined);
  };
  /** 요청을 내고, 카드가 뜨면 answer로 답한다. 규칙·비서가 답하면 card는 false다. */
  const ask = async (req: Req, answer = true) => {
    const before = cards().length;
    let reply: PermissionReply | undefined;
    const done = asker!(req).then((r) => (reply = r));
    await until(() => reply !== undefined || cards().length > before);
    const card = cards().length > before;
    if (card) await c.handle({ type: "permission.answer", id: cards().at(-1)!.id, allow: answer });
    await done;
    return { card, allow: reply!.allow };
  };
  const times = async (n: number, req: Req, answer = true) => {
    for (let i = 0; i < n; i++) await ask(req, answer);
  };
  const offers = () => goal().offers ?? [];
  const accept = (ok = true) => c.handle({ type: "goal.rule", goalId: goal().id, offerId: offers()[0]!.id, accept: ok });
  const rules = async () => (await new RuleStore(file).load()).rules;
  const errors = () => sent.flatMap((m) => (m.type === "error" ? [m.message] : []));
  return { c, sent, inputs, goal, cards, start, ask, times, offers, accept, rules, errors, finishTurn: () => releases.splice(0).forEach((r) => r()) };
}

const save = (rules: object[]) => writeFile(file, JSON.stringify({ rules: rules.map((r, i) => ({ id: `r${i}`, project: repo, enabled: true, createdAt: 0, ...r })), declined: [] }));
const allowBash = (command: string, allow = true) => ({ type: "permission", tool: "Bash", command, allow });

test("같은 요청에 같은 답이 3번 연속일 때만 한 번 제안하고, 받아들인 것만 규칙이 된다", async () => {
  const t = setup();
  await t.start();
  await t.times(2, bash("bun test"));
  expect(t.offers()).toEqual([]);
  // 다른 답이 끼면 처음부터 다시 센다.
  await t.ask(bash("bun test"), false);
  await t.times(2, bash("bun test"));
  expect(t.offers()).toEqual([]);
  await t.ask(bash("bun test"));
  expect(t.offers()).toEqual([{ id: expect.any(String), tool: "Bash", command: "bun test", allow: true }]);
  await t.ask(bash("bun test"));
  expect(t.offers()).toHaveLength(1);
  // 답하기 전에는 규칙이 아니다.
  expect(await t.rules()).toEqual([]);

  await t.accept();
  expect(t.offers()).toEqual([]);
  expect(await t.rules()).toMatchObject([{ project: repo, enabled: true, type: "permission", tool: "Bash", command: "bun test", allow: true }]);
  const before = t.inputs.length;
  expect(await t.ask(bash("bun test"))).toEqual({ card: false, allow: true });
  expect(t.goal().log.at(-1)).toMatchObject({ action: "rule", note: "규칙으로 허용: Bash bun test" });
  expect(t.inputs).toHaveLength(before);
});

test("명령이 조금만 달라도 적용하지 않는다", async () => {
  await save([allowBash("bun test")]);
  const t = setup();
  await t.start();
  for (const command of ["bun test ", "bun  test", "bun test ./a", "Bun test", "bun test && ls"]) expect((await t.ask(bash(command))).card).toBe(true);
  expect((await t.ask({ tool: "Bash", input: { command: "bun test", dangerouslyDisableSandbox: true } })).card).toBe(true);
  expect((await t.ask(bash("bun test"))).card).toBe(false);
});

test("needsHuman을 먼저 본다: 위험한 요청은 허용 규칙을 제안하지도 적용하지도 않는다", async () => {
  const t = setup();
  await t.start();
  await t.times(4, bash("rm -rf build"));
  expect(t.offers()).toEqual([]);
  await t.c.close();

  await save([allowBash("rm -rf build"), allowBash("git push origin main"), { type: "permission", tool: "Edit", dir: ".claude", allow: true }]);
  const u = setup();
  await u.start();
  for (const req of [bash("rm -rf build"), bash("git push origin main"), edit(".claude/settings.json")]) expect((await u.ask(req)).card).toBe(true);
});

test("거부는 위험한 요청에도 제안하고 적용한다", async () => {
  const t = setup();
  await t.start();
  await t.times(3, bash("rm -rf build"), false);
  expect(t.offers()).toMatchObject([{ allow: false }]);
  await t.accept();
  expect(await t.ask(bash("rm -rf build"))).toEqual({ card: false, allow: false });
  expect(t.goal().log.at(-1)!.note).toBe("규칙으로 거부: Bash rm -rf build");
});

test("MCP 도구와 팩의 commit 도구에는 제안하지도 적용하지도 않는다", async () => {
  await save([{ type: "permission", tool: "mcp__toss__order", command: "x", allow: true }]);
  const t = setup();
  await t.start();
  for (const req of [{ tool: "mcp__toss__order", input: { command: "x" } }, { tool: "Bash", server: "gateway", input: { command: "bun test" } }, { tool: "gateway.order", server: "gateway", input: {} }]) {
    for (let i = 0; i < 4; i++) expect((await t.ask(req)).card).toBe(true);
  }
  expect(t.offers()).toEqual([]);
});

test("믿지 않는 worktree에서는 제안하지도 적용하지도 않고, 답변 규칙도 싣거나 저장하지 않는다", async () => {
  await rm(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, stdio: "ignore" });
  await writeFile(path.join(repo, "a.txt"), "1\n");
  git("add", ".");
  git("commit", "-qm", "init");
  git("branch", "other");
  await save([allowBash("bun test"), { type: "answer", text: "비밀 규칙" }]);
  const t = setup([{ action: "ask_user", question: "할까요?", note: "n" }, go]);
  await t.c.handle({ type: "workspace.open", dir: repo });
  await t.c.handle({ type: "chat.open", harness: "claude", workspaceId: repo, chatId: "main", worktree: "w1", branch: "other" });
  await t.c.handle({ type: "goal.start", workspaceId: repo, chatId: "main", text: "목표" });
  await until(() => t.goal()?.status === "waiting-user");
  expect(t.goal().untrusted).toBe(true);
  expect(t.inputs[0]!.rules).toEqual([]);
  await t.c.handle({ type: "goal.reply", goalId: t.goal().id, text: "네", rule: "늘 네" });
    expect(t.errors().at(-1)).toContain("믿지 않는 worktree");
  await t.c.handle({ type: "goal.reply", goalId: t.goal().id, text: "네" });
  await until(() => t.goal().status === "running");
  await Bun.sleep(10);
  for (let i = 0; i < 4; i++) expect((await t.ask(bash("bun test"))).card).toBe(true);
  expect(t.offers()).toEqual([]);
});

test("파일 규칙은 링크를 푼 실제 폴더로 비교한다", async () => {
  const outside = path.join(tmp, "outside");
  await mkdir(outside);
  await mkdir(path.join(repo, "lib"));
  // 프로젝트 안의 이름이지만 밖을 가리키는 폴더와, 안의 다른 폴더를 가리키는 폴더.
  await symlink(outside, path.join(repo, "src", "out"));
  await symlink(path.join(repo, "lib"), path.join(repo, "alias"));
  await save([{ type: "permission", tool: "Edit", dir: "src", allow: true }, { type: "permission", tool: "Edit", dir: "src/out", allow: true }, { type: "permission", tool: "Edit", dir: "lib", allow: true }]);
  const t = setup();
  await t.start();
  expect((await t.ask(edit("src/a.ts"))).card).toBe(false);
  expect((await t.ask(edit(path.join(repo, "src", "b.ts")))).card).toBe(false);
  expect((await t.ask(edit("alias/c.ts"))).card).toBe(false);
  expect((await t.ask(edit("src/out/a.ts"))).card).toBe(true);
  expect((await t.ask(edit("../outside/a.ts"))).card).toBe(true);
  // 같은 폴더가 아니면(하위 폴더 포함), 다른 도구면 적용하지 않는다.
  expect((await t.ask(edit("src/deep/a.ts"))).card).toBe(true);
  expect((await t.ask({ tool: "Write", input: { file_path: "src/a.ts" } })).card).toBe(true);
  await t.times(3, edit("src/out/a.ts"));
  expect(t.offers()).toEqual([]);
});

test("파일 수정은 도구와 폴더가 같으면 같은 종류이고, 아니요를 고른 것은 다시 제안하지 않는다", async () => {
  const t = setup();
  await t.start();
  for (const name of ["a", "b", "c"]) await t.ask(edit(`src/${name}.ts`));
  expect(t.offers()).toMatchObject([{ tool: "Edit", dir: "src", allow: true }]);
  await t.accept(false);
  await t.times(4, edit("src/d.ts"));
  expect([t.offers(), await t.rules()]).toEqual([[], []]);
  await t.c.close();
  // 앱을 다시 켜도 기억한다.
  const u = setup();
  await u.start();
  await u.times(3, edit("src/a.ts"));
  expect(u.offers()).toEqual([]);
});

test("꺼 둔 규칙은 적용하지 않고, 설정에서 켜고 끄고 지운다", async () => {
  await save([allowBash("bun test")]);
  const t = setup();
  await t.start();
  const listed = () => t.sent.filter((m) => m.type === "rules").at(-1);
  await t.c.handle({ type: "rules.set", id: "r0", enabled: false });
  expect(listed()).toMatchObject({ rules: [{ id: "r0", enabled: false }] });
  expect((await t.ask(bash("bun test"))).card).toBe(true);
  await t.times(3, bash("bun test"));
  expect(t.offers()).toEqual([]);
  await t.c.handle({ type: "rules.delete", id: "r0" });
  expect(listed()).toEqual({ type: "rules", rules: [] });
  await t.c.handle({ type: "rules.set", id: "r0", enabled: "예" as unknown as boolean });
    expect(t.errors().at(-1)).toContain("올바르지");
  await t.c.handle({ type: "rules.list" }, "phone");
    expect(t.errors().at(-1)).toContain("폰에서");
});

test("비용 상한에 닿았으면 규칙이 있어도 사람에게 묻는다", async () => {
  await save([allowBash("bun test"), allowBash("ls", false)]);
  const t = setup([go], { judgeCost: 0.1 });
  await t.start({ maxUsd: 0.05 });
  expect((await t.ask(bash("bun test"))).card).toBe(true);
  expect((await t.ask(bash("ls"))).card).toBe(true);
});

test("규칙 파일이 깨졌으면 규칙 없이 사람에게 묻고 알리며, 파일은 그대로 둔다", async () => {
  for (const broken of ["{ 깨짐", JSON.stringify({ rules: [{ type: "permission", allow: true }], declined: [] })]) {
    await writeFile(file, broken);
    const t = setup();
    await t.start({ autonomy: "auto" });
    // 비서가 권한까지 답하는 목표라도 사람에게 묻는다.
    expect((await t.ask(bash("bun test"))).card).toBe(true);
    expect(t.inputs.filter((i) => i.pending)).toEqual([]);
    expect(t.goal().ruleError).toContain("규칙 파일을 읽지 못했습니다");
    await t.times(3, bash("bun test"));
    expect(t.offers()).toEqual([]);
    await t.c.handle({ type: "rules.list" });
    expect(t.sent.filter((m) => m.type === "rules").at(-1)).toMatchObject({ rules: [], error: expect.stringContaining("goal-rules.json") });
    await t.c.handle({ type: "rules.delete", id: "r0" });
    expect(t.errors().at(-1)).toContain("읽지 못했습니다");
    expect(await readFile(file, "utf8")).toBe(broken);
    await t.c.close();
  }
});

test("질문에 '다음에도 이렇게'로 답하면 고친 글을 저장해 다음 판단의 프롬프트에 넣는다", async () => {
  const t = setup([{ action: "ask_user", question: "테스트도 돌릴까요?", note: "n" }, go]);
  await t.c.handle({ type: "workspace.open", dir: repo });
  await t.c.handle({ type: "chat.open", harness: "claude", workspaceId: repo, chatId: "main" });
  await t.c.handle({ type: "goal.start", workspaceId: repo, chatId: "main", text: "목표", autonomy: "auto" });
  await until(() => t.goal()?.status === "waiting-user");
  await t.c.handle({ type: "goal.reply", goalId: t.goal().id, text: "네", rule: "가".repeat(1001) });
    expect(t.errors().at(-1)).toContain("1~1000자");
  expect(t.goal().status).toBe("waiting-user");
  await t.c.handle({ type: "goal.reply", goalId: t.goal().id, text: "네", rule: "테스트는 늘 돌린다" });
  await until(() => t.inputs.length === 2);
  expect(t.inputs[1]!.rules).toEqual(["테스트는 늘 돌린다"]);
  expect(await t.rules()).toMatchObject([{ type: "answer", text: "테스트는 늘 돌린다", project: repo }]);
  await until(() => t.goal().status === "running");
  await Bun.sleep(10);
  // 권한 판단에도 싣고, MCP 도구의 판단에는 싣지 않는다.
  await t.ask(bash("ls"));
  await t.ask({ tool: "mcp__x__read", input: {} });
  expect(t.inputs.slice(2).map((i) => i.rules)).toEqual([["테스트는 늘 돌린다"], []]);
});

test("일반 채팅의 승인은 바꾸지 않는다", async () => {
  await save([allowBash("bun test")]);
  const t = setup();
  await t.c.handle({ type: "workspace.open", dir: repo });
  await t.c.handle({ type: "chat.open", harness: "claude", workspaceId: repo, chatId: "main" });
  const private_ = t.c as unknown as { askPermission(w: string, c: string, req: Req): Promise<PermissionReply> };
  void private_.askPermission(repo, "main", bash("bun test"));
  await until(() => t.cards().length === 1);
});

test("이어달리기의 단계 세션에도 같은 규칙과 제안이 적용된다", async () => {
  await save([allowBash("bun test"), allowBash("rm -rf build")]);
  const t = setup([]);
  await t.start({ relay: { stages: [{ name: "계획", model: "opus" }, { name: "검증", model: "sonnet" }] } });
  expect(await t.ask(bash("bun test"))).toEqual({ card: false, allow: true });
  expect((await t.ask(bash("rm -rf build"))).card).toBe(true);
  expect(t.cards().at(-1)!.stage).toBe("계획");
  await t.times(3, bash("ls"));
  expect(t.offers()).toMatchObject([{ command: "ls", allow: true }]);
});

test("폰은 규칙 글을 보내거나 제안에 답하거나 규칙을 고칠 수 없다", () => {
  expect(phoneCommand({ type: "goal.reply", goalId: "g", text: "네", rule: "늘 허용" }, { control: true })).toEqual({ type: "goal.reply", goalId: "g", text: "네" });
  for (const msg of [{ type: "goal.rule", goalId: "g", offerId: "o", accept: true }, { type: "rules.list" }, { type: "rules.delete", id: "r" }] as const) {
    expect(() => phoneCommand(msg, { control: true })).toThrow();
  }
});

test("믿는 worktree의 목표는 프로젝트의 규칙을 쓰고, 파일 폴더는 worktree 안에서 비교한다", async () => {
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  await writeFile(path.join(repo, "src", "a.txt"), "1\n");
  git("add", ".");
  git("commit", "-qm", "init");
  await save([allowBash("bun test"), { type: "permission", tool: "Edit", dir: "src", allow: true }]);
  const t = setup();
  await t.start({}, { worktree: "w1" });
  expect(t.goal().cwd).not.toBe(repo);
  expect((await t.ask(bash("bun test"))).card).toBe(false);
  expect((await t.ask(edit("src/a.txt"))).card).toBe(false);
  // 원래 폴더의 파일은 이 목표의 작업 폴더 밖이다.
  expect((await t.ask(edit(path.join(repo, "src", "a.txt")))).card).toBe(true);
});
