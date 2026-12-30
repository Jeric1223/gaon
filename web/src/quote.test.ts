import { expect, test } from "bun:test";
import { quoteCode, quoteDiff, quoteReply, quoteTerminal } from "./quote";

test("편집기에서 고른 줄: 경로:줄 범위와 확장자 언어 코드 블록", () => {
  expect(quoteCode({ path: "src/a.ts", from: 3, to: 4, text: "const a = 1;\nconst b = 2;" })).toBe("`src/a.ts:3-4`\n```ts\nconst a = 1;\nconst b = 2;\n```");
  expect(quoteCode({ path: "Makefile", from: 7, to: 7, text: "all:" })).toBe("`Makefile:7`\n```\nall:\n```");
});

test("worktree 파일은 worktree 이름을 앞에 붙이고, 코드 안의 ``` 때문에 블록이 깨지지 않게 울타리를 늘린다", () => {
  expect(quoteCode({ path: "README.md", from: 1, to: 3, text: "a\n```js\nb", worktree: "ab12" })).toBe("`ab12: README.md:1-3`\n````md\na\n```js\nb\n````");
});

test("diff에서 고른 줄: +/− 표시를 살린 diff 블록, 새 쪽 줄 범위", () => {
  const rows = [
    { line: 10, kind: "ctx" as const, text: "keep" },
    { line: 11, kind: "del" as const, text: "old" },
    { line: 11, kind: "add" as const, text: "new" },
  ];
  expect(quoteDiff("a.ts", rows)).toBe("`a.ts:10-11` 변경\n```diff\n keep\n-old\n+new\n```");
  expect(quoteDiff("a.ts", [])).toBeNull();
});

test("selectedLines: 고른 줄 전체(다음 줄 맨 앞에서 끝나면 그 줄은 빼고), 고른 게 없으면 커서 줄", async () => {
  const { EditorSelection, EditorState } = await import("@codemirror/state");
  const { selectedLines } = await import("./quote");
  const doc = "a\nbb\nccc\n";
  const at = (anchor: number, head?: number) => EditorState.create({ doc, selection: EditorSelection.single(anchor, head) });
  expect(selectedLines(at(2, 5))).toEqual({ from: 2, to: 2, text: "bb" });
  expect(selectedLines(at(0, 4))).toEqual({ from: 1, to: 2, text: "a\nbb" });
  expect(selectedLines(at(6))).toEqual({ from: 3, to: 3, text: "ccc" });
});

test("터미널 글은 코드 블록으로, 길면 뒤쪽을 남기고 잘랐다고 적는다", () => {
  expect(quoteTerminal("$ ls\n```x```")).toBe("````\n$ ls\n```x```\n````");
  const long = quoteTerminal("a".repeat(5) + "b".repeat(20_000));
  expect(long).toBe(`(앞부분 5자를 잘랐습니다)\n\`\`\`\n${"b".repeat(20_000)}\n\`\`\``);
});

test("고른 답은 줄마다 > 인용이고 4,000자까지다", () => {
  expect(quoteReply("\n첫 줄\n\n  둘째 줄\n\n")).toBe("> 첫 줄\n>\n>   둘째 줄\n");
  const long = quoteReply("가".repeat(4001));
  expect(long).toBe(`> ${"가".repeat(4000)}\n> …(뒤를 잘랐습니다)\n`);
});
