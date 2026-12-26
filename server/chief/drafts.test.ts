// 초안의 값 확인.
import { expect, test } from "bun:test";
import { draftContent } from "./drafts";

const base = { projectId: "a", text: " 고쳐 ", maxSteps: 5, autonomy: "ask-user" };

test("빈 값은 빼고 앞뒤 빈칸을 지운다. 적지 않은 상한·방식은 기본값이다", () => {
  expect(draftContent({ ...base, verify: "  " })).toEqual({ projectId: "a", text: "고쳐", maxSteps: 5, autonomy: "ask-user" });
  expect(draftContent({ projectId: "a", text: "x" })).toEqual({ projectId: "a", text: "x", maxSteps: 30, autonomy: "ask-user" });
  expect(draftContent({ ...base, verify: " bun test ", maxUsd: 2, extra: "버림" })).toEqual({ projectId: "a", text: "고쳐", verify: "bun test", maxUsd: 2, maxSteps: 5, autonomy: "ask-user" });
});

test("범위를 벗어난 값과 보이지 않는 글자는 거부한다", () => {
  const bad: [Record<string, unknown>, string][] = [
    [{ projectId: "" }, "프로젝트"],
    [{ text: " " }, "적어"],
    [{ text: "가".repeat(4001) }, "4000자"],
    [{ verify: "a".repeat(501) }, "500자"],
    [{ verify: "echo ok\u202e; rm x" }, "보이지 않는"],
    [{ verify: "echo ok\rrm x" }, "보이지 않는"],
    [{ text: "a\u200bb" }, "보이지 않는"],
    [{ text: "a\u2028b" }, "보이지 않는"],
    [{ maxUsd: 0 }, "비용 상한"],
    [{ maxUsd: NaN }, "비용 상한"],
    [{ maxUsd: "5" }, "비용 상한"],
    [{ maxSteps: 0 }, "지시 상한"],
    [{ maxSteps: 101 }, "지시 상한"],
    [{ maxSteps: 1.5 }, "지시 상한"],
    [{ autonomy: "bypass" }, "권한 방식"],
  ];
  for (const [over, message] of bad) expect(() => draftContent({ ...base, ...over })).toThrow(message);
});
