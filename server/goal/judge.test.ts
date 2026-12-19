import { expect, test } from "bun:test";
import type { Goal } from "../../shared/protocol";
import { JUDGE, turnCost, type ChatSession, type OpenSessionOptions } from "../harness/manager";
import { createJudge, judgePrompt, parseDecision, type JudgeInput } from "./judge";

const goal: Goal = { id: "g", workspaceId: "/w", chatId: "main", cwd: "/w", text: "README 쓰기", autonomy: "ask-user", model: "sonnet", step: 7, maxSteps: 30, costUsd: 0, status: "deciding", log: Array.from({ length: 40 }, (_, i) => ({ at: 0, step: i, action: "instruct", note: `일지${i}끝` })), createdAt: 0, updatedAt: 0 };
const input: JudgeInput = { goal, lastReply: "가".repeat(10_000), diffStat: "a.ts | 2 +", userNotes: ["영어로 써"] };

test("turnCost는 누적값의 차액이고 기준을 모르면 세지 않는다", () => {
  expect(turnCost(0.5, 0.2)).toBeCloseTo(0.3);
  expect(turnCost(0.5, undefined)).toBeUndefined();
});

test("비서는 읽기 도구만 가진다", () => {
  expect(JUDGE.options.tools).toEqual(["Read", "Grep", "Glob"]);
  expect(JUDGE.parity).toBe("isolated");
});

test("프롬프트에 목표·횟수·최근 일지 30줄·잘린 답·사용자 글이 들어간다", () => {
  const p = judgePrompt(input);
  for (const s of ["README 쓰기", "7/30", "일지39끝", "일지10끝", "영어로 써", "a.ts | 2 +"]) expect(p).toContain(s);
  expect(p).not.toContain("일지9끝");
  expect(Buffer.byteLength(p.match(/가+/)![0])).toBeLessThanOrEqual(8192);
});

test("note나 필수 필드가 없는 결정은 버린다", () => {
  expect(parseDecision({ action: "instruct", text: "해", note: "n" })).toEqual({ action: "instruct", text: "해", note: "n" });
  expect(parseDecision({ action: "instruct", text: "해" })).toBeUndefined();
  expect(parseDecision({ action: "instruct", note: "n" })).toBeUndefined();
  expect(parseDecision({ action: "permit", note: "n" })).toBeUndefined();
  expect(parseDecision({ action: "answer", answers: {}, note: "n" })).toBeUndefined();
  expect(parseDecision({ action: "nope", note: "n" })).toBeUndefined();
});

test("결정 없이 끝나면 한 번 더 열고, 비용을 합치고, 권한 요청은 거부한다", async () => {
  const opened: OpenSessionOptions[] = [];
  let closed = 0;
  const judge = createJudge((o) => {
    opened.push(o);
    return {
      async *send() {
        expect(await o.askPermission({ tool: "Bash" })).toEqual({ allow: false });
        yield { type: "done", costUsd: 0.1 };
      },
      interrupt: async () => {},
      close: async () => void closed++,
    } satisfies ChatSession;
  });
  const r = await judge(input);
  expect(r.decision).toBeUndefined();
  expect(r.costUsd).toBeCloseTo(0.2);
  expect(opened.length).toBe(2);
  expect(closed).toBe(2);
  expect(opened[0]!.judge).toBeTruthy();
});
