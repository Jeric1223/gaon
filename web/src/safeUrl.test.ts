import { expect, test } from "bun:test";
import { safeHttpsUrl } from "./safeUrl";

test("https만 통과하고 javascript:·http:·깨진 값·빈 값은 null", () => {
  expect(safeHttpsUrl("https://corp.tossinvest.com/ko/open-api")?.host).toBe("corp.tossinvest.com");
  for (const bad of ["javascript:alert(1)", "http://example.com", "data:text/html,x", "not a url", "", undefined]) expect(safeHttpsUrl(bad)).toBeNull();
});
