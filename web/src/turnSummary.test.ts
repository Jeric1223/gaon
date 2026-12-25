import { expect, test } from "bun:test";
import type { ChatMessage } from "./store";
import { gist, turnSummary } from "./turnSummary";

test("gist: 서식·코드·표·마커를 빼고 본문 앞부분만 남긴다", () => {
  expect(gist("## 결과\n**로그인 오류**를 `auth.ts`에서 고쳤고 테스트가 모두 통과했습니다. 새로 고침하면 됩니다.\n\n둘째 문단")).toBe("로그인 오류를 auth.ts에서 고쳤고 테스트가 모두 통과했습니다. 새로 고침하면 됩니다.");
  expect(gist("끝났습니다.\n\n- 하나\n- 둘\n\n```\ncode\n```")).toBe("끝났습니다. 하나 둘");
  expect(gist("# 제목만\n\n| a | b |\n|---|---|\n| 1 | 2 |")).toBe("제목만");
  expect(gist('<<skill-suggest {"name":"x"}>>')).toBe("");
  expect([...gist("가".repeat(300))].length).toBe(120);
});

test("turnSummary: 마지막 턴만 보고, 같은 파일은 한 번, 실패한 도구는 세지 않는다", () => {
  const tool = (text: string, input: unknown, status: "done" | "failed" = "done"): ChatMessage => ({ role: "tool", text, input, status });
  const messages: ChatMessage[] = [
    { role: "user", text: "이전" }, tool("Write", { file_path: "/old" }), { role: "assistant", text: "옛 답" },
    { role: "user", text: "고쳐 줘", at: 1000 }, { role: "assistant", text: "먼저 읽어 보겠습니다" },
    tool("Edit", { file_path: "/a" }), tool("Edit", { file_path: "/a" }), tool("Write", { file_path: "/b" }), tool("Edit", { file_path: "/c" }, "failed"), tool("Bash", { command: "ls" }),
    { role: "assistant", text: "고쳤습니다." },
  ];
  const r = turnSummary(messages, 6000);
  expect(r.gist).toBe("고쳤습니다.");
  expect(r.work).toStartWith("파일 2개 수정 · 명령 1개 · ");
  expect(turnSummary([], 0)).toEqual({ gist: "", work: "" });
});
