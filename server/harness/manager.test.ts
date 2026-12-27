import { expect, test } from "bun:test";
import { CHAT_ONLY, claudeDecision, claudeEvents, toolOutput, claudeModelOptions, codexModelOptions, contextTokens, openSession, claudeParity } from "./manager";

const base = {
  cwd: "/tmp",
  gateway: { url: "http://127.0.0.1:1/mcp", headers: {}, allowedTools: [] },
  askPermission: async () => ({ allow: false }),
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

test("claudeEvents: assistant의 텍스트와 tool_use를 id·입력과 함께 이벤트로", () => {
  const m = { type: "assistant", message: { content: [
    { type: "text", text: "보겠습니다" },
    { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } },
  ] } };
  expect(claudeEvents(m)).toEqual([
    { type: "text", text: "보겠습니다" },
    { type: "tool", id: "t1", name: "Bash", status: "started", input: { command: "ls" } },
  ]);
});

test("claudeEvents: user 메시지의 tool_result는 그 id의 완료·실패", () => {
  const m = { type: "user", message: { content: [
    { type: "tool_result", tool_use_id: "t1", content: "ok" },
    { type: "tool_result", tool_use_id: "t2", content: "boom", is_error: true },
  ] } };
  expect(claudeEvents(m)).toEqual([
    { type: "tool", id: "t1", name: "", status: "completed", output: "ok" },
    { type: "tool", id: "t2", name: "", status: "failed", output: "boom" },
  ]);
});

test("toolOutput: 글 조각을 잇고, 사진은 표시만 하고, 길면 잘랐다고 적는다", () => {
  expect(toolOutput([{ type: "text", text: "a" }, { type: "image", source: { data: "x".repeat(99) } }, { type: "text", text: "b" }])).toBe("a\n[이미지]\nb");
  expect(toolOutput({ output: "나옴", exitCode: 0 })).toBe("나옴");
  expect(toolOutput({ output: "나옴", exitCode: 2 })).toBe("나옴\n(종료 코드 2)");
  expect(toolOutput({ a: 1 })).toBe('{"a":1}');
  for (const none of [undefined, null, "", []]) expect(toolOutput(none)).toBeUndefined();
  expect(toolOutput("가".repeat(20_005))).toBe(`${"가".repeat(20_000)}\n… (5자 더 있음)`);
});

test("claudeEvents: 서브에이전트 메시지는 주 대화에 내보내지 않는다", () => {
  const m = { type: "assistant", parent_tool_use_id: "task1", message: { content: [{ type: "text", text: "sub" }] } };
  expect(claudeEvents(m)).toEqual([]);
});

test("claudeEvents: 서브에이전트의 tool_use는 부모 도구 id를 단 subtool로(글은 여전히 내보내지 않는다)", () => {
  const m = { type: "assistant", parent_tool_use_id: "task1", message: { content: [
    { type: "text", text: "sub" },
    { type: "tool_use", id: "s1", name: "Read", input: { file_path: "/a/b.ts" } },
  ] } };
  expect(claudeEvents(m)).toEqual([{ type: "subtool", parent: "task1", name: "Read", input: { file_path: "/a/b.ts" } }]);
});

test("claudeDecision: 허용·거부, 질문 답변은 updatedInput.answers로 싣는다", () => {
  expect(claudeDecision({ input: { a: 1 } }, { allow: true })).toEqual({ behavior: "allow" });
  expect(claudeDecision({ input: {} }, { allow: false })).toEqual({ behavior: "deny", message: "사용자가 거부했습니다" });
  expect(claudeDecision({ input: { questions: [{ question: "Q" }] } }, { allow: true, answers: { Q: "A" } })).toEqual({
    behavior: "allow",
    updatedInput: { questions: [{ question: "Q" }], answers: { Q: "A" } },
  });
});

test("대화 전용 세션은 파일·셸 도구가 없고 사용자 설정을 읽지 않는다", () => {
  expect(CHAT_ONLY.parity).toBe("isolated");
  expect(CHAT_ONLY.options.tools).toEqual(["WebSearch", "WebFetch", "AskUserQuestion"]);
});

test("대화 전용은 Claude가 아니면 거부", async () => {
  const ev = await first(openSession({ ...base, harness: "codex", mcp: undefined, chatOnly: true }));
  expect(ev).toMatchObject({ type: "error", kind: "refused" });
});

test("Gemini 하네스는 거부한다: ACP 세션이 사용자 MCP 서버를 끌 수 없어(isolated 미지원) 게이트웨이 밖 도구를 막지 못한다", async () => {
  const ev = await first(openSession({ ...base, harness: "gemini", mcp: undefined }));
  expect(ev).toMatchObject({ type: "error", kind: "refused", message: expect.stringContaining("MCP") });
});

test("claudeParity: 고른 가지 worktree(untrusted)는 프로젝트 설정·훅을 읽지 않는다(isolated)", () => {
  expect(claudeParity({})).toBe("project");
  expect(claudeParity({ untrusted: true })).toBe("isolated");
  expect(claudeParity({ chatOnly: true })).toBe("isolated");
});
