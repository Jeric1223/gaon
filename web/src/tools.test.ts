import { expect, test } from "bun:test";
import { chipSummary, diffExtras, joinAnswer, latestTodos, lineDiff, parseQuestions, toolDiff, toolLabel, toolSummary, workspacePath } from "./tools";

test("toolSummary: 도구별로 한 줄 요약을 뽑는다", () => {
  expect(toolSummary("Bash", { command: "ls -la" })).toBe("ls -la");
  expect(toolSummary("Read", { file_path: "/a/b/c.ts" })).toBe("c.ts");
  expect(toolSummary("Edit", { file_path: "/a/b/c.ts", old_string: "x", new_string: "y" })).toBe("c.ts");
  expect(toolSummary("Grep", { pattern: "foo" })).toBe("foo");
  expect(toolSummary("WebFetch", { url: "https://x.dev" })).toBe("https://x.dev");
  expect(toolSummary("Unknown", { a: 1 })).toBe("");
  expect(toolSummary("Bash", undefined)).toBe("");
});

test("toolSummary: 여러 줄 명령은 첫 줄만", () => {
  expect(toolSummary("Bash", { command: "cd x\nls" })).toBe("cd x …");
});

test("toolLabel: MCP 도구는 서버 접두어를 뗀다", () => {
  expect(toolLabel("mcp__gaon__toss_get_price")).toBe("toss_get_price");
  expect(toolLabel("Bash")).toBe("Bash");
});

test("toolDiff: Edit·Write·MultiEdit만 이전/이후 텍스트를 낸다", () => {
  expect(toolDiff("Edit", { file_path: "/p/a.ts", old_string: "a", new_string: "b" })).toEqual({ path: "/p/a.ts", hunks: [{ before: "a", after: "b" }] });
  expect(toolDiff("Write", { file_path: "/p/a.ts", content: "new" })).toEqual({ path: "/p/a.ts", hunks: [{ before: "", after: "new" }] });
  expect(toolDiff("MultiEdit", { file_path: "/p/a.ts", edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d" }] })).toEqual({
    path: "/p/a.ts",
    hunks: [{ before: "a", after: "b" }, { before: "c", after: "d" }],
  });
  expect(toolDiff("Bash", { command: "ls" })).toBeNull();
  expect(toolDiff("Edit", { file_path: "/p/a.ts" })).toBeNull();
});

test("lineDiff: 공통 줄은 유지, 바뀐 줄은 -/+로", () => {
  expect(lineDiff("a\nb\nc", "a\nB\nc")).toEqual([
    { op: " ", text: "a" },
    { op: "-", text: "b" },
    { op: "+", text: "B" },
    { op: " ", text: "c" },
  ]);
  expect(lineDiff("", "x")).toEqual([{ op: "+", text: "x" }]);
});

test("diffExtras: Diff가 보여 주지 않는 나머지 입력(replace_all 등)을 돌려준다", () => {
  expect(diffExtras("Edit", { file_path: "/a", old_string: "x", new_string: "y", replace_all: true })).toEqual({ replace_all: true });
  expect(diffExtras("Write", { file_path: "/a", content: "x" })).toBeNull();
  expect(diffExtras("Bash", { command: "ls" })).toBeNull();
});

test("diffExtras: MultiEdit 각 edit의 추가 키와 문자열이 아닌 Diff 필드도 드러낸다", () => {
  expect(
    diffExtras("MultiEdit", { file_path: "/a", edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d", replace_all: true }] }),
  ).toEqual({ edits: [{ index: 1, replace_all: true }] });
  expect(diffExtras("Edit", { file_path: "/a", old_string: 5, new_string: "y" })).toEqual({ old_string: 5 });
});

test("parseQuestions: AskUserQuestion 입력을 읽고 모양이 틀리면 null", () => {
  const input = { questions: [{ question: "Q?", header: "H", multiSelect: true, options: [{ label: "A", description: "a" }, { label: "B" }] }] };
  expect(parseQuestions(input)).toEqual([{ question: "Q?", header: "H", multiSelect: true, options: [{ label: "A", description: "a" }, { label: "B" }] }]);
  expect(parseQuestions({ questions: [{ question: "Q?" }] })).toBeNull();
  expect(parseQuestions({})).toBeNull();
});

test("joinAnswer: 고른 라벨과 직접 입력을 쉼표로 잇는다", () => {
  expect(joinAnswer(["A", "B"], "")).toBe("A, B");
  expect(joinAnswer(["A"], " 기타 ")).toBe("A, 기타");
  expect(joinAnswer([], "")).toBe("");
});

test("toolSummary: 서브에이전트는 종류와 설명, TodoWrite는 완료 개수", () => {
  expect(toolSummary("Task", { description: "코드 조사", subagent_type: "Explore" })).toBe("Explore: 코드 조사");
  expect(toolSummary("Agent", { description: "코드 조사" })).toBe("코드 조사");
  expect(toolSummary("TodoWrite", { todos: [{ content: "a", status: "completed" }, { content: "b", status: "pending" }] })).toBe("1/2 완료");
});

test("latestTodos: 마지막 TodoWrite의 목록, 다 끝났거나 없으면 null", () => {
  const todo = (todos: unknown) => ({ role: "tool" as const, text: "TodoWrite", status: "done" as const, input: { todos } });
  const first = todo([{ content: "a", status: "pending", activeForm: "a 하는 중" }]);
  const second = todo([{ content: "a", status: "completed" }, { content: "b", status: "in_progress", activeForm: "b 하는 중" }]);
  expect(latestTodos([first, { role: "assistant", text: "x" }, second])).toEqual([
    { content: "a", status: "completed", activeForm: "" },
    { content: "b", status: "in_progress", activeForm: "b 하는 중" },
  ]);
  expect(latestTodos([todo([{ content: "a", status: "completed" }])])).toBeNull();
  expect(latestTodos([{ role: "user", text: "q" }])).toBeNull();
  expect(latestTodos([todo("깨진 입력")])).toBeNull();
});

test("workspacePath: 도구가 준 경로를 워크스페이스 기준 경로로 바꾼다. 밖이면 null", () => {
  expect(workspacePath("/Users/me/app/src/a.ts", "/Users/me/app")).toBe("src/a.ts");
  expect(workspacePath("/Users/me/app/src/a.ts", "/Users/me/app/")).toBe("src/a.ts");
  expect(workspacePath("src/a.ts", "/Users/me/app")).toBe("src/a.ts");
  expect(workspacePath("./src/a.ts", "/Users/me/app")).toBe("src/a.ts");
  expect(workspacePath("/Users/me/app2/a.ts", "/Users/me/app")).toBeNull();
  expect(workspacePath("/etc/hosts", "/Users/me/app")).toBeNull();
  expect(workspacePath("../x.ts", "/Users/me/app")).toBeNull();
});

test("chipSummary: Bash는 설명을 먼저 보인다. 권한 카드가 쓰는 toolSummary는 명령 그대로다", () => {
  const input = { command: "rm -rf build", description: " 빌드 폴더 지우기 " };
  expect(chipSummary("Bash", input)).toBe("빌드 폴더 지우기");
  expect(toolSummary("Bash", input)).toBe("rm -rf build");
});

test("chipSummary: 설명이 없거나 비었거나 문자열이 아니면 명령 첫 줄", () => {
  for (const description of [undefined, "", "  ", 3, { a: 1 }, null]) expect(chipSummary("Bash", { command: "cd x\nls", description })).toBe("cd x …");
  expect(chipSummary("Bash", undefined)).toBe("");
});

test("chipSummary: Bash가 아닌 도구는 toolSummary와 같다", () => {
  expect(chipSummary("Read", { file_path: "/a/c.ts", description: "읽기" })).toBe("c.ts");
});
