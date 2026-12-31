// 이어달리기 목표를 Connection까지 붙여 본다. 모델은 부르지 않는다(가짜 하네스·비서·세션 기록).
import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, ChatSettings, Goal, GoalStart, RelayStage, ServerMsg, TranscriptItem } from "../../shared/protocol";
import { Connection, type ConnectionDeps } from "../connection";
import type { OpenSessionOptions } from "../harness/manager";
import type { Decision, JudgeInput } from "./judge";
import type { Clock } from "./limitResume";
import { GoalStore } from "./store";

let tmp: string;
beforeEach(async () => void (tmp = await mkdtemp(path.join(tmpdir(), "relay-"))));
afterEach(() => rm(tmp, { recursive: true, force: true }));

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 1500 && !cond(); i++) await Bun.sleep(2);
  expect(cond()).toBe(true);
};

const STAGES: RelayStage[] = [
  { name: "계획", model: "opus", effort: "high" },
  { name: "구현", model: "sonnet", effort: "medium" },
  { name: "검증", model: "sonnet", effort: "high" },
];
const go = (text = "더 해"): Decision => ({ action: "instruct", text, note: "n" });
const next = (baton = "바통"): Decision => ({ action: "next", baton, note: "넘김" });
const back = (baton = "고쳐"): Decision => ({ action: "back", baton, note: "문제 발견" });
const done: Decision = { action: "done", evidence: "e", note: "n" };

let seq = 0;
interface Session {
  id: string;
  options: OpenSessionOptions;
  settings: ChatSettings;
  texts: string[];
  closed: boolean;
  interrupted: number;
}

/** 같은 records를 넘기면 앱을 껐다 켠 것처럼 세션 기록이 남는다. */
/** 껐다고 친 연결의 마지막 저장을 기다린다. 두 저장소가 같은 파일을 동시에 쓰면 안 된다. */
const quit = async (c: Connection) => {
  await c.close();
  await Bun.sleep(50);
};

function setup(decisions: Decision[], o: { goals?: GoalStore; records?: Map<string, TranscriptItem[]>; hold?: (text: string) => boolean; ask?: (text: string) => boolean; worktreeRoot?: string; limit?: (text: string) => boolean; extra?: Partial<ConnectionDeps> } = {}) {
  const sent: ServerMsg[] = [];
  const sessions: Session[] = [];
  const inputs: JudgeInput[] = [];
  const order: string[] = [];
  const answers: boolean[] = [];
  const records = o.records ?? new Map<string, TranscriptItem[]>();
  const releases: Array<() => void> = [];
  const deps: ConnectionDeps = {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: {
      list: () => ["claude", "codex"].map((id) => ({ id, label: id, installed: true, loginCommand: "", installHint: "" })),
      open: (options) => {
        const s: Session = { id: options.resume ?? `s${++seq}`, options, settings: {}, texts: [], closed: false, interrupted: 0 };
        sessions.push(s);
        let release = () => {};
        return {
          async *send(text: string): AsyncGenerator<ChatEvent> {
            s.texts.push(text);
            order.push(`send ${s.id}`);
            if (o.ask?.(text)) answers.push((await options.askPermission({ tool: "Bash", input: { command: "ls" } })).allow);
            if (o.hold?.(text)) await new Promise<void>((r) => releases.push((release = r)));
            order.push(`end ${s.id}`);
            records.set(s.id, [...(records.get(s.id) ?? []), { type: "user", text }, { type: "text", text: `${s.id}의 답` }]);
            if (o.limit?.(text)) {
              yield { type: "error", kind: "limit", message: "한도", sessionId: s.id };
              return;
            }
            yield { type: "text", text: `${s.id}의 답` };
            yield { type: "done", sessionId: s.id, costUsd: 0.5 };
          },
          configure: (c: ChatSettings) => void (s.settings = c),
          options: async () => ({ models: [{ id: "opus", label: "Opus", efforts: ["low", "high"] }, { id: "sonnet", label: "Sonnet", efforts: ["low", "medium", "high"] }], permissionModes: ["default" as const, "acceptEdits" as const] }),
          interrupt: async () => void (s.interrupted++, order.push(`interrupt ${s.id}`), release()),
          close: async () => void ((s.closed = true), release()),
        };
      },
    },
    history: { list: async () => [], has: async (_c, id) => records.has(id), read: async (_c, id) => (records.has(id) ? { items: records.get(id)! } : null), raw: async (_c, id) => (!records.has(id) ? null : { from: 0, next: 0, text: records.get(id)!.map((it) => (it.type === "user" || it.type === "text" ? JSON.stringify({ type: it.type === "user" ? "user" : "assistant", message: { content: it.text } }) : "")).join("\n") }) },
    startGateway: async () => {
      throw new Error("안 씀");
    },
    goals: o.goals ?? new GoalStore(),
    judge: async (i) => {
      inputs.push(structuredClone(i));
      const decision = decisions.shift();
      if (!decision) await new Promise(() => {});
      return { decision, costUsd: 0.1 };
    },
    chatDir: path.join(tmp, "chats"),
    ...(o.worktreeRoot ? { worktreeRoot: o.worktreeRoot } : {}),
    ...o.extra,
  };
  const c = new Connection((m) => sent.push(m), deps);
  const goal = (): Goal => sent.flatMap((m) => (m.type === "goal.update" ? [m.goal] : [])).at(-1)!;
  const open = async (harness = "claude", extra: { worktree?: string; branch?: string } = {}, dir = tmp) => {
    await c.handle({ type: "workspace.open", dir });
    await c.handle({ type: "chat.open", harness, workspaceId: dir, ...extra });
  };
  const start = (over: Partial<GoalStart> = {}, dir = tmp) => c.handle({ type: "goal.start", workspaceId: dir, chatId: "main", text: "목표 글", relay: { stages: STAGES }, ...over });
  const status = (s: Goal["status"]) => until(() => goal()?.status === s);
  const errors = () => sent.flatMap((m) => (m.type === "error" ? [m.message] : []));
  /** 원래 채팅의 세션(첫 번째) 뒤가 단계 세션이다. */
  const stageSessions = () => sessions.slice(1);
  return { c, sent, sessions, stageSessions, inputs, order, answers, records, goal, open, start, status, errors, release: () => releases.splice(0).forEach((r) => r()) };
}

test("완주: 단계마다 새 세션이 바통만 받고, 지시·비용을 합치고, 단계 채팅은 따로 드러나지 않는다", async () => {
  const t = setup([next("계획 바통"), next("구현 바통"), done]);
  await t.open();
  await t.c.handle({ type: "chat.configure", workspaceId: tmp, chatId: "main", settings: { permissionMode: "acceptEdits" } });
  await t.start();
  await t.status("done");

  const stages = t.stageSessions();
  expect(stages.map((s) => s.settings)).toEqual(STAGES.map((s) => ({ model: s.model, effort: s.effort, permissionMode: "acceptEdits" })));
  expect(stages.map((s) => [s.options.cwd, s.options.resume, s.texts.length])).toEqual([[tmp, undefined, 1], [tmp, undefined, 1], [tmp, undefined, 1]]);
  expect(stages[1]!.texts[0]).toContain("목표 글");
  expect(stages[1]!.texts[0]).toContain("계획 바통");
  expect(stages[1]!.texts[0]).toContain('지금은 "구현" 단계');
  expect(stages[1]!.texts[0]).not.toContain(`${stages[0]!.id}의 답`);
  expect(t.sessions[0]!.texts).toEqual([]);
  expect(t.goal().relay!.runs.map((r) => r.line)).toEqual(["목표를 받아 시작", "바통을 받아 시작", "바통을 받아 시작"]);
  expect(t.inputs.map((i) => i.lastReply)).toEqual(stages.map((s) => `${s.id}의 답`));

  const g = t.goal();
  expect(g.step).toBe(3);
  expect(g.costUsd).toBeCloseTo(1.8);
  expect(g.relay!.runs.map((r) => [r.stage, r.status, r.steps, r.sessionId])).toEqual(stages.map((s, i) => [i, "done", 1, s.id]));
  expect(g.relay!.runs.reduce((n, r) => n + r.costUsd, 0)).toBeCloseTo(g.costUsd);
  await until(() => stages.every((s) => s.closed));
  expect(t.sessions[0]!.closed).toBe(false);
  // 화면이 모르는 채팅 id의 chat.*는 탭을 만든다. 단계 소식은 relay.item으로만 간다.
  expect(t.sent.filter((m) => m.type.startsWith("chat.") && "chatId" in m && m.chatId !== "main")).toEqual([]);
  expect(t.sent.some((m) => m.type === "chat.event" || m.type === "chat.user")).toBe(false);
  expect(t.sent.filter((m) => m.type === "relay.item" && m.item.type === "done").map((m) => (m as { run: number }).run)).toEqual([0, 1, 2]);
});

test("마지막 단계 전의 완료는 받지 않고 일시정지한다", async () => {
  const t = setup([done]);
  await t.open();
  await t.start();
  await t.status("paused");
  expect(t.goal().pauseReason).toContain("done은 고를 수 없습니다");
  expect(t.goal().relay!.current).toBe(0);
});

test("마지막 단계가 문제를 찾으면 앞 단계를 새 세션으로 다시 연다", async () => {
  const t = setup([next(), next(), back("버그를 고쳐"), next(), done]);
  await t.open();
  await t.start();
  await t.status("done");
  const { relay } = t.goal();
  expect(relay!.backs).toBe(1);
  expect(relay!.runs.map((r) => `${r.stage}:${r.round}:${r.status}`)).toEqual(["0:1:done", "1:1:done", "2:1:failed", "1:2:done", "2:2:done"]);
  expect(t.stageSessions()[3]!.texts[0]).toContain("버그를 고쳐");
});

test("완료 검사가 실패하면 앞 단계로 돌아가고, 3번을 넘으면 이유를 적고 일시정지한다", async () => {
  const t = setup([next(), next(), done, next(), done, next(), done, next(), done]);
  await t.open();
  await t.start({ verify: "echo 검사출력; false" });
  await t.status("paused");
  const g = t.goal();
  expect(g.relay!.backs).toBe(3);
  expect(g.pauseReason).toContain("3번을 넘어");
  expect(g.relay!.runs.filter((r) => r.stage === 1)).toHaveLength(4);
  // 검사 출력은 지시가 아닌 자료로 감싼다.
  expect(g.relay!.runs.find((r) => r.stage === 1 && r.round === 2)!.baton).toContain("<자료>\n검사출력");
});

test("지시 상한과 비용 상한은 모든 단계를 합쳐 센다", async () => {
  const a = setup([next(), next(), done]);
  await a.open();
  await a.start({ maxSteps: 2 });
  await a.status("paused");
  expect([a.goal().pauseReason, a.goal().step]).toEqual(["지시 상한", 2]);
  await a.c.close();

  const b = setup([next(), next(), done]);
  await b.open();
  await b.start({ maxUsd: 1 });
  await b.status("paused");
  expect([b.goal().pauseReason, b.goal().step]).toEqual(["비용 상한", 2]);
});

test("단계의 권한 요청은 원래 채팅에 단계 이름과 함께 뜬다", async () => {
  const t = setup([next(), next(), done], { ask: (text) => text.includes('지금은 "계획" 단계') });
  await t.open();
  await t.start();
  await until(() => t.sent.some((m) => m.type === "permission.request"));
  const ask = t.sent.find((m) => m.type === "permission.request") as Extract<ServerMsg, { type: "permission.request" }>;
  expect([ask.chatId, ask.stage]).toEqual(["main", "계획"]);
  await t.status("waiting-user");
  await t.c.handle({ type: "permission.answer", id: ask.id, allow: true });
  await t.status("done");
  expect(t.answers).toEqual([true]);
});

test("중단하면 도는 단계의 턴을 끊고 세션을 닫는다", async () => {
  const t = setup([next()], { hold: () => true });
  await t.open();
  await t.start();
  await until(() => t.order.length > 0);
  await t.c.handle({ type: "goal.stop", goalId: t.goal().id });
  await t.status("stopped");
  const stage = t.stageSessions()[0]!;
  await until(() => stage.closed);
  expect(stage.interrupted).toBeGreaterThan(0);
  expect(t.stageSessions()).toHaveLength(1);
});

test("원래 채팅에 말을 걸면 일시정지하고 단계의 턴을 끝낸 뒤에 보낸다", async () => {
  const t = setup([next()], { hold: (text) => text.includes("단계") });
  await t.open();
  await t.start();
  await until(() => t.order.length > 0);
  const stage = t.stageSessions()[0]!;
  await t.c.handle({ type: "chat.send", workspaceId: tmp, chatId: "main", text: "잠깐" });
  expect(t.goal().status).toBe("paused");
  const origin = t.sessions[0]!.id;
  expect(t.order.indexOf(`end ${stage.id}`)).toBeLessThan(t.order.indexOf(`send ${origin}`));
  expect(t.order).toContain(`interrupt ${stage.id}`);
});

test("원래 채팅을 닫으면 목표를 중단하고 단계 세션을 닫는다", async () => {
  const t = setup([next()], { hold: () => true });
  await t.open();
  await t.start();
  await until(() => t.order.length > 0);
  await t.c.handle({ type: "chat.close", workspaceId: tmp, chatId: "main" });
  await t.status("stopped");
  expect(t.sessions.every((s) => s.closed)).toBe(true);
});

/** 둘째 단계가 도는 중에 앱을 끄고 다시 켠다. */
async function restart(keepRecords: boolean) {
  const file = path.join(tmp, "goals.json");
  const records = new Map<string, TranscriptItem[]>();
  // 둘째 단계의 첫 턴은 끝나고(세션 id가 남고), 둘째 턴이 도는 중에 끈다.
  const a = setup([next("계획 바통"), go("둘째 지시")], { goals: new GoalStore(file), records, hold: (text) => text === "둘째 지시" });
  await a.open();
  await a.start();
  await until(() => a.order.length === 5);
  const before = a.goal();
  await quit(a.c);
  if (!keepRecords) records.clear();

  const b = setup([go("이어서"), next(), done], { goals: new GoalStore(file), records });
  await b.open();
  await b.c.handle({ type: "goal.resume", goalId: before.id });
  await b.status("done");
  return { before, b };
}

test("다시 켠 뒤 재개하면 하던 단계의 세션을 잇는다", async () => {
  const { before, b } = await restart(true);
  const session = b.stageSessions()[0]!;
  const stored = before.relay!.runs[1]!.sessionId!;
  expect(session.options.resume).toBe(stored);
  expect(session.texts).toEqual(["이어서"]);
  expect(b.inputs[0]!.lastReply).toBe(`${stored}의 답`);
  // 지난 단계의 대화도 읽는다.
  await b.c.handle({ type: "relay.read", workspaceId: tmp, goalId: before.id, run: 0 });
  const log = b.sent.filter((m) => m.type === "relay.log").at(-1) as Extract<ServerMsg, { type: "relay.log" }>;
  expect(log.items!.at(-1)).toMatchObject({ type: "text", text: `${before.relay!.runs[0]!.sessionId}의 답` });
});

test("단계 대화의 도구 결과는 그 회차의 기록에서 준다", async () => {
  const { before, b } = await restart(true);
  const sessionId = before.relay!.runs[0]!.sessionId!;
  b.records.set(sessionId, [
    { type: "tool", id: "x", name: "Bash", status: "started" },
    { type: "tool", id: "x", name: "", status: "completed", output: "단계 결과" },
  ]);
  const at = { type: "chat.tool" as const, workspaceId: tmp, chatId: "main", id: "x", goalId: before.id };
  await b.c.handle({ ...at, run: 0 });
  expect(b.sent.filter((m) => m.type === "chat.tool").at(-1)).toEqual({ ...at, run: 0, name: "Bash", output: "단계 결과" });
  await b.c.handle({ ...at, run: 99 });
  expect(b.errors().at(-1)).toBe("없는 단계입니다");
});

test("이어달리기 실행 기록은 회차마다 나눠 주고, 기록이 없는 회차는 없다고 한다", async () => {
  const { before, b } = await restart(true);
  b.records.delete(before.relay!.runs[0]!.sessionId!);
  await b.c.handle({ type: "runlog.read", workspaceId: tmp, chatId: "main", goalId: before.id });
  const log = b.sent.filter((m) => m.type === "runlog").at(-1) as Extract<ServerMsg, { type: "runlog" }>;
  expect(log.sections.map((s) => s.label)).toEqual(["계획 1회차", "구현 1회차", "검증 1회차"]);
  expect(log.sections[0]).toEqual({ label: "계획 1회차", missing: true, steps: [] });
  expect(log.sections[1]!.steps.map((s) => s.kind)).toContain("text");
  expect(log.sections[2]!.missing).toBeUndefined();
});

test("세션 기록이 없으면 받았던 바통으로 그 단계를 새로 연다", async () => {
  const { before, b } = await restart(false);
  const session = b.stageSessions()[0]!;
  expect(session.options.resume).toBeUndefined();
  expect(session.texts[0]).toContain("계획 바통");
  expect(session.texts[0]).toContain('지금은 "구현" 단계');
  await b.c.handle({ type: "relay.read", workspaceId: tmp, goalId: before.id, run: 0 });
  expect(b.sent.filter((m) => m.type === "relay.log").at(-1)).toMatchObject({ error: "이 단계의 대화 기록이 없습니다" });
  await expect(b.c.handle({ type: "relay.read", workspaceId: tmp, goalId: before.id, run: 99 })).resolves.toBeUndefined();
  expect(b.errors().at(-1)).toBe("없는 단계입니다");
});

test("단계 값이 틀리거나 Claude 채팅이 아니면 시작하지 않고 이유를 알린다", async () => {
  const t = setup([]);
  await t.open();
  const [a, b] = STAGES as [RelayStage, RelayStage];
  const bad: Array<[unknown, string]> = [
    [[a], "2~5개"],
    [[a, b, a, b, a, b], "2~5개"],
    ["문자열", "2~5개"],
    [[a, { ...b, name: "  " }], "이름은 1~40자"],
    [[a, { ...b, name: "가".repeat(41) }], "이름은 1~40자"],
    [[a, null], "이름은 1~40자"],
    [[a, { ...b, model: "없는 모델" }], "고를 수 없습니다"],
    [[a, { ...b, model: 3 }], "모델이 올바르지"],
    [[a, { ...b, effort: "최고" }], "추론 강도가 올바르지"],
    [[{ ...a, effort: "medium" }, b], "Opus에서 쓸 수 없습니다"],
  ];
  for (const [stages, why] of bad) {
    await t.start({ relay: { stages: stages as RelayStage[] } });
    expect(t.errors().at(-1)).toContain(why);
  }
  expect(t.sent.some((m) => m.type === "goal.update")).toBe(false);

  const codex = setup([]);
  await codex.open("codex");
  await codex.start();
  expect(codex.errors().at(-1)).toContain("Claude 채팅에서만");
});

test("화면이 보낸 권한 모드는 쓰지 않고 원래 채팅의 값을 따른다", async () => {
  const t = setup([next(), next(), done]);
  await t.open();
  await t.start({ relay: { stages: STAGES, permissionMode: "bypassPermissions" } });
  await t.status("done");
  expect(t.stageSessions().map((s) => s.settings.permissionMode)).toEqual(["default", "default", "default"]);
});

test("직접 고른 가지의 worktree 채팅이면 단계도 그 폴더에서 신뢰하지 않고 돈다", async () => {
  const repo = path.join(tmp, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, stdio: "ignore" });
  await writeFile(path.join(repo, "a.txt"), "1\n");
  git("add", ".");
  git("commit", "-qm", "init");
  git("branch", "other");
  const t = setup([next(), next(), done], { worktreeRoot: path.join(tmp, "wt") });
  await t.open("claude", { worktree: "w1", branch: "other" }, repo);
  await t.start({}, repo);
  await t.status("done");
  const origin = t.sessions[0]!.options;
  expect(origin.untrusted).toBe(true);
  expect(t.stageSessions().map((s) => [s.options.cwd, s.options.untrusted])).toEqual(Array(3).fill([origin.cwd, true]));
});

test("단계를 열지 못하면 이유를 적고 일시정지한다", async () => {
  const t = setup([]);
  await t.open();
  const harness = (t.c as unknown as { stages: { deps: { open(): never } } }).stages.deps;
  harness.open = () => {
    throw new Error("세션을 만들 수 없음");
  };
  await t.start();
  await t.status("paused");
  expect(t.goal().pauseReason).toBe("세션을 만들 수 없음");
});

test("예전 목표 기록과 이어달리기를 켜지 않은 목표는 그대로다", async () => {
  const file = path.join(tmp, "goals.json");
  const old = { id: "old", workspaceId: tmp, chatId: "main", cwd: tmp, text: "옛 목표", autonomy: "ask-user", model: "sonnet", step: 1, maxSteps: 30, costUsd: 1, status: "done", log: [], createdAt: 1, updatedAt: 1 };
  await writeFile(file, JSON.stringify([old]));
  const t = setup([go("해"), done], { goals: new GoalStore(file) });
  await t.open();
  await t.c.handle({ type: "goal.list", workspaceId: tmp });
  expect(t.sent.filter((m) => m.type === "goal.list").at(-1)).toMatchObject({ goals: [old] });
  await t.c.handle({ type: "goal.start", workspaceId: tmp, chatId: "main", text: "새 목표" });
  await t.status("done");
  expect(t.sessions).toHaveLength(1);
  expect(t.sessions[0]!.texts[0]).toContain("해");
  expect(t.goal().relay).toBeUndefined();
  expect(JSON.parse(await readFile(file, "utf8"))[0]).toEqual(old);
});

test("단계를 여는 사이에 중단해도 세션이 남지 않는다", async () => {
  const file = path.join(tmp, "goals.json");
  const records = new Map<string, TranscriptItem[]>();
  const a = setup([go("둘째 지시")], { goals: new GoalStore(file), records, hold: (text) => text === "둘째 지시" });
  await a.open();
  await a.start();
  await until(() => a.order.length === 3);
  const { id } = a.goal();
  await quit(a.c);

  const b = setup([], { goals: new GoalStore(file), records });
  await b.open();
  const stages = (b.c as unknown as { stages: { deps: { read(cwd: string, id: string): Promise<unknown> } } }).stages.deps;
  const read = stages.read;
  let reading = false;
  let finish = () => {};
  stages.read = async (cwd, session) => {
    reading = true;
    await new Promise<void>((r) => (finish = r));
    return read(cwd, session);
  };
  await b.c.handle({ type: "goal.resume", goalId: id });
  await until(() => reading);
  await b.c.handle({ type: "goal.stop", goalId: id });
  finish();
  await b.status("stopped");
  await until(() => b.stageSessions().length === 1 && b.stageSessions()[0]!.closed);
});

test("단계 턴이 사용량 한도에 걸리면 리셋 뒤에 같은 단계 세션으로 이어 간다", async () => {
  let now = 1_000_000_000;
  let timers: { at: number; fn: () => void }[] = [];
  const clock: Clock = {
    now: () => now,
    after: (ms, fn) => {
      const timer = { at: now + ms, fn };
      timers.push(timer);
      return () => void (timers = timers.filter((x) => x !== timer));
    },
  };
  const reset = now + 3600_000;
  let limited = false;
  const t = setup([go("이어서"), next(), next(), done], {
    limit: () => !limited && (limited = true),
    extra: { clock, usage: async () => ({ fiveHour: 100, resets: { fiveHour: reset } }) },
  });
  await t.open();
  await t.start();
  await until(() => t.goal()?.resumeAt !== undefined);
  expect([t.goal().status, t.goal().pauseReason, t.goal().resumeAt]).toEqual(["paused", "사용량 한도", reset + 60_000]);
  now = reset + 120_000;
  for (const timer of timers.splice(0)) timer.fn();
  await t.status("done");
  const stages = t.stageSessions();
  expect(stages).toHaveLength(3);
  expect(stages[0]!.texts).toEqual([expect.stringContaining('지금은 "계획" 단계'), "이어서"]);
  expect(t.sessions[0]!.texts).toEqual([]);
});
