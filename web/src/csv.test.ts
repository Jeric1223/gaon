import { expect, test } from "bun:test";
import { parseDelimited, toCsv } from "./csv";

test("따옴표 안의 쉼표·줄바꿈·겹따옴표를 살린다", () => {
  expect(parseDelimited('a,b\n"x, y","줄\n바꿈"\n"그는 ""안녕""",3\n', ",")).toEqual([
    ["a", "b"],
    ["x, y", "줄\n바꿈"],
    ['그는 "안녕"', "3"],
  ]);
});

test("CRLF와 끝 빈 줄을 처리하고, 탭 구분도 읽는다", () => {
  expect(parseDelimited("a\tb\r\n1\t2\r\n", "\t")).toEqual([["a", "b"], ["1", "2"]]);
  expect(parseDelimited("", ",")).toEqual([]);
});

test("행 수 한도를 넘으면 자른다", () => {
  expect(parseDelimited("1\n2\n3\n4\n", ",", 2)).toEqual([["1"], ["2"]]);
});

test("CSV로 적으면 NULL과 빈 문자열이 구분되고, 특수 문자가 있는 값도 다시 읽힌다", () => {
  const rows = [["1", null, ""], ['그는 "안녕"', "a,b", "줄\n바꿈"], ["007", " 앞뒤 ", "9223372036854775807"]];
  const csv = toCsv(["id", "이름, 별명", "c"], rows);
  expect(csv.split("\r\n").slice(0, 2)).toEqual(['id,"이름, 별명",c', '1,,""']);
  expect(parseDelimited(csv, ",")).toEqual([["id", "이름, 별명", "c"], ["1", "", ""], ...(rows.slice(1) as string[][])]);
});
