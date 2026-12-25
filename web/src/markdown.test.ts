import { expect, test } from "bun:test";
import { parseBlocks, parseInline } from "./markdown";

test("제목·문단·목록을 블록으로 나눈다", () => {
  expect(parseBlocks("# 제목\n본문 한 줄\n\n- a\n- b\n\n1. x\n2. y")).toEqual([
    { t: "heading", level: 1, text: "제목" },
    { t: "p", text: "본문 한 줄" },
    { t: "ul", items: ["a", "b"] },
    { t: "ol", items: ["x", "y"] },
  ]);
});

test("코드 펜스는 언어와 내용을 보존하고 안의 마크다운은 해석하지 않는다", () => {
  expect(parseBlocks("```ts\n# not heading\nconst a = 1\n```\n끝")).toEqual([
    { t: "code", lang: "ts", text: "# not heading\nconst a = 1" },
    { t: "p", text: "끝" },
  ]);
});

test("스트리밍 중 닫히지 않은 펜스도 코드로 그린다", () => {
  expect(parseBlocks("```\nopen")).toEqual([{ t: "code", lang: "", text: "open" }]);
});

test("인용문은 quote 블록", () => {
  expect(parseBlocks("> 인용\n> 둘째")).toEqual([{ t: "quote", text: "인용\n둘째" }]);
});

test("인라인: 코드·굵게·http(s) 링크", () => {
  expect(parseInline("a `b` **c** [d](https://x.io)")).toEqual([
    { k: "text", text: "a " },
    { k: "code", text: "b" },
    { k: "text", text: " " },
    { k: "bold", text: "c" },
    { k: "text", text: " " },
    { k: "link", text: "d", href: "https://x.io" },
  ]);
});

test("javascript: 같은 링크는 링크가 아니라 글자로 둔다", () => {
  expect(parseInline("[x](javascript:alert(1))")).toEqual([{ k: "text", text: "[x](javascript:alert(1))" }]);
});

test("HTML은 해석하지 않고 글자 그대로 둔다", () => {
  expect(parseInline("<img src=x onerror=1>")).toEqual([{ k: "text", text: "<img src=x onerror=1>" }]);
});

test("표: 머리·정렬·행을 나누고 앞뒤 문단과 섞이지 않는다", () => {
  expect(parseBlocks("정리하면\n| 영역 | 기능 | 수 |\n|---|:-:|--:|\n| 채팅 | **굵게** | 3 |\n| 짧은 줄 |\n\n끝")).toEqual([
    { t: "p", text: "정리하면" },
    { t: "table", head: ["영역", "기능", "수"], align: [null, "center", "right"], rows: [["채팅", "**굵게**", "3"], ["짧은 줄", "", ""]] },
    { t: "p", text: "끝" },
  ]);
});

test("표: 양끝 |가 없어도 되고, \\\\|는 글자 |, <br>은 줄바꿈, 빈 칸은 유지한다", () => {
  expect(parseBlocks("a | b\n--- | ---\nx \\| y | 1<br>2\n| | z |")).toEqual([
    { t: "table", head: ["a", "b"], align: [null, null], rows: [["x | y", "1\n2"], ["", "z"]] },
  ]);
});

test("표가 아닌 것: 구분 줄이 없거나 칸 수가 다르거나 코드 안이면 그대로 둔다", () => {
  expect(parseBlocks("| a | b |")).toEqual([{ t: "p", text: "| a | b |" }]);
  expect(parseBlocks("| a | b |\n|---|").map((b) => b.t)).toEqual(["p"]);
  expect(parseBlocks("```\n| a |\n|---|\n```").map((b) => b.t)).toEqual(["code"]);
});
