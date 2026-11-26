import { expect, test } from "bun:test";
import { filterCommands, slashQuery } from "./slash";

test("slashQuery는 / 로 시작하고 아직 공백이 없을 때만 검색어를 돌려준다", () => {
  expect(slashQuery("/")).toBe("");
  expect(slashQuery("/com")).toBe("com");
  expect(slashQuery("/compact ")).toBeNull();
  expect(slashQuery("hi /com")).toBeNull();
  expect(slashQuery("")).toBeNull();
  expect(slashQuery("/tmp/a")).toBeNull();
});

test("filterCommands는 앞부분이 맞는 것을 먼저, 이름 중간이 맞는 것을 뒤에 둔다", () => {
  const list = [
    { name: "compact", kind: "harness" as const },
    { name: "deploy", kind: "custom" as const },
    { name: "weekly-report", kind: "skill" as const },
    { name: "report", kind: "skill" as const },
  ];
  expect(filterCommands(list, "rep").map((c) => c.name)).toEqual(["report", "weekly-report"]);
  expect(filterCommands(list, "").length).toBe(4);
  expect(filterCommands(list, "REP").map((c) => c.name)).toEqual(["report", "weekly-report"]);
});
