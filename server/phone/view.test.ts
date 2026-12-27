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
