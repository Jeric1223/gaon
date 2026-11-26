import { expect, test } from "bun:test";
import { rankFiles } from "./quickOpen";

const paths = ["web/src/store.ts", "web/src/store.test.ts", "server/connection.ts", "shared/protocol.ts", "docs/stories.md"];

test("빈 검색어는 앞에서부터 limit개", () => {
  expect(rankFiles(paths, "", 2)).toEqual(["web/src/store.ts", "web/src/store.test.ts"]);
});

test("글자가 순서대로 다 있어야 하고 대소문자는 무시한다", () => {
  expect(rankFiles(paths, "CONN", 10)).toEqual(["server/connection.ts"]);
  expect(rankFiles(paths, "zzz", 10)).toEqual([]);
});

test("파일 이름에서 이어 맞은 것이 경로에 흩어져 맞은 것보다 앞, 같으면 짧은 이름이 앞", () => {
  expect(rankFiles(paths, "store", 10)).toEqual(["web/src/store.ts", "web/src/store.test.ts", "docs/stories.md"]);
  expect(rankFiles(paths, "sto", 10).slice(0, 2)).toEqual(["web/src/store.ts", "docs/stories.md"]);
  expect(rankFiles(paths, "proto", 10)[0]).toBe("shared/protocol.ts");
});
