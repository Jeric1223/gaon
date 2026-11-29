import { expect, test } from "bun:test";
import { activityLabel, elapsedLabel } from "./activity";
import type { ChatMessage } from "./store";

const user: ChatMessage = { role: "user", text: "질문" };

test("응답을 기다리는 중이면 생각 중", () => {
  expect(activityLabel([user], 0)).toBe("생각 중…");
  expect(activityLabel([user, { role: "assistant", text: "답" }], 0)).toBe("생각 중…");
  expect(activityLabel([user, { role: "tool", text: "Read", status: "done" }], 0)).toBe("생각 중…");
});

test("마지막 도구가 실행 중이면 작업 중과 도구 이름", () => {
  expect(activityLabel([user, { role: "tool", text: "Bash", status: "running" }], 0)).toBe("작업 중… · Bash");
});

test("권한·질문 카드가 떠 있으면 카드가 대신 말하므로 표시하지 않는다", () => {
  expect(activityLabel([user], 1)).toBeNull();
});

test("경과 시간은 초, 1분부터는 분과 초", () => {
  expect(elapsedLabel(0)).toBe("0초");
  expect(elapsedLabel(12_400)).toBe("12초");
  expect(elapsedLabel(65_000)).toBe("1분 5초");
});
