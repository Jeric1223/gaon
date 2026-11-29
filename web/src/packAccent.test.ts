import { expect, test } from "bun:test";
import { packAccent } from "./packAccent";

test("매니페스트에 theme.accent가 있으면 그 색을 쓴다", () => {
  expect(packAccent({ id: "finance", theme: { accent: "#16a34a" } })).toBe("#16a34a");
});

test("accent가 없으면 id로 정한 색을 쓴다. 같은 id는 늘 같은 색, 다른 id는 다른 색", () => {
  expect(packAccent({ id: "finance" })).toBe(packAccent({ id: "finance" }));
  expect(packAccent({ id: "finance" })).not.toBe(packAccent({ id: "fitness" }));
  expect(packAccent({ id: "finance" })).toMatch(/^hsl\(\d+ 60% 62%\)$/);
});
