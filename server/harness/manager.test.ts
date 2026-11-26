import { expect, test } from "bun:test";
import { claudeModelOptions, codexModelOptions, contextTokens, openSession } from "./manager";

const base = {
  cwd: "/tmp",
  gateway: { url: "http://127.0.0.1:1/mcp", headers: {}, allowedTools: [] },
  askPermission: async () => false,
};
const withCommit = { toss: { command: "npx", args: [], tools: { toss_submit_prepared_order: "commit" as const } } };

const first = async (s: ReturnType<typeof openSession>) => (await s.send("hi").next()).value;

test("commit 도구가 있는 팩에서 gemini는 거부", async () => {
  const ev = await first(openSession({ ...base, harness: "gemini", mcp: withCommit }));
  expect(ev).toMatchObject({ type: "error", kind: "refused" });
});

test("알 수 없는 하네스는 거부", async () => {
  const ev = await first(openSession({ ...base, harness: "nope", mcp: undefined }));
  expect(ev).toMatchObject({ type: "error", kind: "refused" });
});

test("Claude 컨텍스트 = 입력 + 캐시 읽기·쓰기 + 출력 토큰", () => {
  expect(contextTokens({ input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, output_tokens: 5 })).toBe(1215);
  expect(contextTokens({ input_tokens: 10, output_tokens: 5 })).toBe(15);
});

test("Claude 모델 목록은 id·이름·추론 강도로 바뀐다", () => {
  expect(claudeModelOptions([
    { value: "opus", displayName: "Opus", description: "", supportedEffortLevels: ["low", "high"] },
    { value: "haiku", displayName: "Haiku", description: "" },
  ])).toEqual([
    { id: "opus", label: "Opus", efforts: ["low", "high"] },
    { id: "haiku", label: "Haiku", efforts: [] },
  ]);
});

test("Codex 모델 목록은 기본 추론 강도를 싣는다", () => {
  expect(codexModelOptions([
    { id: "gpt-x", display_name: "GPT X", reasoning_efforts: [{ id: "low" }, { id: "high" }], default_reasoning_effort: "high" },
  ])).toEqual([{ id: "gpt-x", label: "GPT X", efforts: ["low", "high"], defaultEffort: "high" }]);
});
