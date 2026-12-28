import { expect, test } from "bun:test";
import { matchesIn } from "./chatFind";

test("대소문자 없이 모든 자리를 찾는다", () => {
  expect(matchesIn(["Foo bar foo"], "foo")).toEqual([
    { start: [0, 0], end: [0, 3] },
    { start: [0, 8], end: [0, 11] },
  ]);
});

test("굵은 글·코드로 나뉜 조각에 걸쳐 있어도 찾는다", () => {
  expect(matchesIn(["설정 ", "파일", "을 연다"], "정 파일을")).toEqual([{ start: [0, 1], end: [2, 1] }]);
});

test("조각 경계에서 끝나거나 시작하면 그 조각 안의 자리로 준다", () => {
  expect(matchesIn(["ab", "cd"], "ab")).toEqual([{ start: [0, 0], end: [0, 2] }]);
  expect(matchesIn(["ab", "cd"], "cd")).toEqual([{ start: [1, 0], end: [1, 2] }]);
});

test("빈 검색어와 없는 글은 결과가 없고, 겹치는 것은 한 번만 센다", () => {
  expect(matchesIn(["abc"], "")).toEqual([]);
  expect(matchesIn(["abc"], "z")).toEqual([]);
  expect(matchesIn(["aaaa"], "aa")).toHaveLength(2);
});
