import { expect, test } from "bun:test";
import type { Goal, ServerMsg, TranscriptItem } from "../../shared/protocol";
import { forMac, forPhone, toolDetail } from "./view";

const at = { workspaceId: "/w", chatId: "main" };
const items: TranscriptItem[] = [
  { type: "tool", id: "a", name: "Bash", status: "started", input: { command: "ls" } },
  { type: "tool", id: "p", name: "mcp__gateway-toss__get_balance", status: "started", input: { account: "1" } },
  { type: "tool", id: "c", name: "gateway.get_balance", status: "completed", output: "잔고 100원" },
  { type: "tool", id: "a", name: "", status: "completed", output: "파일들" },
  { type: "tool", id: "p", name: "", status: "completed", output: "잔고 100원" },
  { type: "tool", id: "gone", name: "", status: "completed", output: "무엇인지 모르는 결과" },
];

test("폰으로 가는 도구 이벤트에는 결과가 없고 입력은 짧다", () => {
  const event = { type: "tool" as const, id: "a", name: "Write", status: "started" as const, input: { file_path: "/a", content: "가".repeat(1000), edits: [{ old: "나".repeat(1000) }] }, output: "비밀" };
  const out = forPhone({ type: "chat.event", ...at, event }) as Extract<ServerMsg, { type: "chat.event" }>;
  expect(JSON.stringify(out)).not.toContain("비밀");
  expect(out.event).toEqual({ type: "tool", id: "a", name: "Write", status: "started", input: { file_path: "/a", content: `${"가".repeat(300)}\n… (700자 더 있음)`, edits: [{ old: `${"나".repeat(300)}\n… (700자 더 있음)` }] } });
  expect(JSON.stringify(forPhone({ type: "chat.transcript", ...at, items }))).not.toContain("잔고");
});

test("사진은 폰에 장수만 보낸다", () => {
  expect(forPhone({ type: "chat.user", ...at, text: "봐", images: [{ data: "AAAA", mediaType: "image/png" }] })).toEqual({ type: "chat.user", ...at, text: "봐", imageCount: 1 });
});

test("목표의 판단 일지는 끝부분만 보낸다", () => {
  const log = Array.from({ length: 100 }, (_, i) => ({ at: i, step: i, action: "instruct", note: "긴".repeat(900) }));
  const m = forPhone({ type: "goal.update", goal: { log, text: "t" } as unknown as Goal }) as Extract<ServerMsg, { type: "goal.update" }>;
  expect(m.goal.log).toHaveLength(30);
  expect(m.goal.log.at(-1)!.step).toBe(99);
  expect(m.goal.log[0]!.note.length).toBeLessThan(520);
});

test("맥 화면에는 도구 결과를 싣지 않는다", () => {
  expect(JSON.stringify(forMac({ type: "chat.transcript", ...at, items }))).not.toContain("output");
  expect(forMac({ type: "chat.event", ...at, event: items[3] as never })).toEqual({ type: "chat.event", ...at, event: { type: "tool", id: "a", name: "", status: "completed" } });
});

test("도구 상세: 입력과 결과를 주되 팩 도구의 결과는 숨기고, 모르는 도구는 주지 않는다", () => {
  expect(toolDetail(items, "a")).toEqual({ name: "Bash", input: { command: "ls" }, output: "파일들" });
  expect(toolDetail(items, "p")).toEqual({ name: "mcp__gateway-toss__get_balance", input: { account: "1" }, hidden: true });
  expect(toolDetail(items, "c")).toEqual({ name: "gateway.get_balance", hidden: true });
  expect(toolDetail(items, "gone")).toBeNull();
  expect(toolDetail(items, "없음")).toBeNull();
});

test("폰의 목표에는 단계 구성·바통·세션 id를 싣지 않는다", () => {
  const goal = { id: "g", text: "t", log: [], relay: { stages: [{ name: "계획", model: "opus" }], permissionMode: "default", current: 0, backs: 0, runs: [{ stage: 0, round: 1, status: "running", baton: "비밀 바통", sessionId: "s1", steps: 0, costUsd: 0 }] } } as unknown as Goal;
  for (const m of [{ type: "goal.update", goal }, { type: "goal.list", workspaceId: "/w", goals: [goal] }] as ServerMsg[]) {
    const out = JSON.stringify(forPhone(m));
    expect(out).toContain('"id":"g"');
    for (const hidden of ["relay", "비밀 바통", "s1"]) expect(out).not.toContain(`${hidden}"`);
  }
  expect(goal.relay).toBeDefined();
});

test("맥 화면으로 가는 단계 대화에도 도구 결과를 싣지 않는다", () => {
  const item = { type: "tool" as const, id: "a", name: "Bash", status: "completed" as const, output: "비밀" };
  const head = { workspaceId: "/w", goalId: "g", run: 0 };
  expect(forMac({ type: "relay.item", chatId: "main", ...head, item })).toEqual({ type: "relay.item", chatId: "main", ...head, item: { type: "tool", id: "a", name: "Bash", status: "completed" } });
  const log = forMac({ type: "relay.log", ...head, items: [item, { type: "text", text: "답" }] });
  expect(log).toEqual({ type: "relay.log", ...head, items: [{ type: "tool", id: "a", name: "Bash", status: "completed" }, { type: "text", text: "답" }] });
  expect(forMac({ type: "relay.log", ...head, error: "없음" })).toEqual({ type: "relay.log", ...head, error: "없음" });
});
