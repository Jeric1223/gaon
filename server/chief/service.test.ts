// 비서 대화: 서버에 하나, 파일에 남고, 다시 켜면 이어진다. 모델은 가짜다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, ChiefState } from "../../shared/protocol";
import { GoalStore } from "../goal/store";
import type { ChatSession, OpenSessionOptions } from "../harness/manager";
import { GoalLimits } from "./limits";
import { ProjectStore } from "./projects";
import { ChiefService, type ChiefDeps } from "./service";

let dir: string;
beforeEach(async () => (dir = await mkdtemp(path.join(tmpdir(), "chiefs-"))));
afterEach(() => rm(dir, { recursive: true, force: true }));

function make(opts: { events?: () => ChatEvent[]; hold?: Promise<void>; limits?: GoalLimits } & Partial<ChiefDeps> = {}) {
  const opened: OpenSessionOptions[] = [];
  const sent: string[] = [];
  let closed = 0;
  const limits = opts.limits ?? new GoalLimits();
  const open = (o: OpenSessionOptions): ChatSession => {
    opened.push(o);
    return {
      async *send(text) {
        sent.push(text);
        await opts.hold;
        yield* opts.events?.() ?? [{ type: "text", text: `답: ${text}` }, { type: "done", sessionId: "s1", costUsd: 0.1 }];
      },
      interrupt: async () => {},
      close: async () => void closed++,
    };
  };
  const chief = new ChiefService({ dir, open, projects: new ProjectStore(), goals: new GoalStore(), limits, ...(opts.hasSession ? { hasSession: opts.hasSession } : {}) });
  return { chief, opened, sent, limits, closed: () => closed };
}

test("여러 번 물어도 세션은 하나이고, 구독한 모두가 같은 대화를 받는다", async () => {
  const t = make();
  const a: ChiefState[] = [];
  const b: ChiefState[] = [];
  t.chief.subscribe((s) => a.push(s));
  const off = t.chief.subscribe((s) => b.push(s));
  await t.chief.send("하나");
  await t.chief.send("둘");
  expect(t.opened).toHaveLength(1);
  expect(a.at(-1)).toEqual({ model: "sonnet", busy: false, drafts: {}, reports: {}, replies: {}, controls: {}, projects: [], items: [{ type: "user", text: "하나" }, { type: "assistant", text: "답: 하나" }, { type: "user", text: "둘" }, { type: "assistant", text: "답: 둘" }] });
  expect(b.at(-1)).toEqual(a.at(-1)!);
  expect(a.some((s) => s.busy)).toBe(true);
  off();
  await t.chief.send("셋");
  expect(b.at(-1)!.items).toHaveLength(4);
});

test("두 창이 동시에 보내도 하나만 받고 세션은 하나다", async () => {
  let go!: () => void;
  const t = make({ hold: new Promise<void>((r) => (go = r)) });
  const first = t.chief.send("첫째");
  await expect(t.chief.send("둘째")).rejects.toThrow("답하는 중");
  go();
  await first;
  expect(t.opened).toHaveLength(1);
  expect(t.sent).toEqual(["첫째"]);
});

test("다시 켜면 대화가 남아 있고 저장한 세션을 잇는다. 파일은 사용자만 읽는다", async () => {
  const before = make();
  await before.chief.send("기억해");
  await before.chief.close();
  expect((await stat(path.join(dir, "chat.json"))).mode & 0o777).toBe(0o600);
  const after = make({ hasSession: async () => true });
  expect((await after.chief.state()).items.map((i) => i.text)).toEqual(["기억해", "답: 기억해"]);
  await after.chief.send("뭐랬지");
  expect(after.opened[0]).toMatchObject({ resume: "s1", cwd: path.join(dir, "work") });
});

test("세션 기록이 없으면 새 맥락이라고 알리고 잇지 않는다", async () => {
  await make().chief.send("처음");
  const t = make({ hasSession: async () => false });
  await t.chief.send("다음");
  expect(t.opened[0]!.resume).toBeUndefined();
  expect((await t.chief.state()).items.map((i) => i.type)).toEqual(["user", "assistant", "user", "notice", "assistant"]);
});

test("비서 세션에는 비서 도구만 정해 주고, 권한은 늘 거절한다", async () => {
  const t = make();
  await t.chief.send("안녕");
  const o = t.opened[0]!;
  expect(o.chief!.allowed).toEqual(["mcp__chief__list_projects", "mcp__chief__project_status", "mcp__chief__read_goal", "mcp__chief__propose_goal", "mcp__chief__reply_to_goal", "mcp__chief__pause_goal", "mcp__chief__resume_goal", "mcp__chief__stop_goal"]);
  expect({ harness: o.harness, mcp: o.mcp, gateway: o.gateway, gateways: o.gateways, judge: o.judge }).toEqual({ harness: "claude", mcp: undefined, gateway: undefined, gateways: undefined, judge: undefined });
  expect(await o.askPermission({ tool: "Bash", input: {} })).toEqual({ allow: false });
});

test("실패는 대화에 보이고 스스로 다시 보내지 않는다. 다음에 보내면 세션을 새로 연다", async () => {
  let fail = true;
  const t = make({ events: () => (fail ? [{ type: "error", kind: "failed", message: "서버 오류", sessionId: "s1", costUsd: 0 }] : [{ type: "done", sessionId: "s1", costUsd: 0 }]) });
  await t.chief.send("안녕");
  expect(t.sent).toEqual(["안녕"]);
  expect((await t.chief.state()).items.at(-1)).toEqual({ type: "notice", text: "비서가 답하지 못했습니다: 서버 오류" });
  expect(t.closed()).toBe(1);
  fail = false;
  await t.chief.send("다시");
  expect(t.opened.map((o) => o.resume)).toEqual([undefined, "s1"]);
});

test("비서의 비용은 하루 비용에 더하고, 상한에 닿으면 한 번 알리되 대화는 막지 않는다", async () => {
  const limits = new GoalLimits();
  await limits.setSettings({ maxConcurrent: 3, dailyUsd: 0.15 });
  const t = make({ limits });
  await t.chief.send("하나");
  expect(await limits.spentToday()).toBe(0.1);
  await t.chief.send("둘");
  await t.chief.send("셋");
  expect(await limits.spentToday()).toBeCloseTo(0.3);
  const notices = (await t.chief.state()).items.filter((i) => i.type === "notice");
  expect(notices).toHaveLength(1);
  expect(notices[0]!.text).toContain("하루 상한($0.15)");
  expect(t.sent).toEqual(["하나", "둘", "셋"]);
});

test("금액을 모르는 비서의 답도 0으로 세지 않는다(하루 한 번)", async () => {
  const t = make({ events: () => [{ type: "done", sessionId: "s1" }] });
  await t.chief.send("하나");
  await t.chief.send("둘");
  expect(await t.limits.spentToday()).toBeCloseTo(20 / 3);
});

test("글과 모델을 확인하고, 모델은 저장한다", async () => {
  const t = make();
  for (const bad of ["", "  ", "가".repeat(8001), 3, undefined]) await expect(t.chief.send(bad)).rejects.toThrow("8000자");
  await expect(t.chief.setModel("gpt")).rejects.toThrow("고를 수 없는 모델");
  await t.chief.setModel("opus");
  expect((await make().chief.state()).model).toBe("opus");
  expect(t.opened).toEqual([]);
});

test("대화 파일이 깨졌으면 .bad로 남기고 알린다", async () => {
  await writeFile(path.join(dir, "chat.json"), "{깨");
  const t = make();
  expect((await t.chief.state()).items).toEqual([{ type: "notice", text: expect.stringContaining("새로 시작합니다") }]);
  expect(await readFile(path.join(dir, "chat.json.bad"), "utf8")).toBe("{깨");
});
