import { expect, test } from "bun:test";
import { quoteResult } from "./toChat";

test("SQL과 오류를 코드 블록으로, 행은 줄 때만 50행까지 넣는다", () => {
  expect(quoteResult({ name: "로컬", sql: "SELECT `a`", error: "syntax" })).toBe("DB `로컬`에서 실행한 SQL\n```sql\nSELECT `a`\n```\n오류\n```\nsyntax\n```");
  const rows = Array.from({ length: 80 }, (_, i) => [String(i), null]);
  const text = quoteResult({ name: "로컬", sql: "SELECT 1", columns: ["id", "n"], rows });
  expect(text).toContain("결과 (50행, 처음 50행)\n```csv\nid,n\n0,\n");
  expect(text).toContain("\n49,\n```");
  expect(text).not.toContain("\n50,");
  expect(quoteResult({ name: "로컬", sql: "SELECT '```'" })).toContain("````sql");
});
