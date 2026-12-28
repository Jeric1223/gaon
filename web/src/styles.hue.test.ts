import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(import.meta.dir, "styles.css"), "utf8");

test("색상각은 --hue 한 곳에만 적혀 있다(내 테마가 바꿀 수 있게)", () => {
  expect(css.match(/\b262\b/g)).toHaveLength(1);
  expect(css).toContain("--hue: 262;");
  expect(css).toContain("--tint: 1;");
});
