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
