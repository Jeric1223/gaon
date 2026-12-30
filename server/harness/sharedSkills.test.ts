import { expect, test } from "bun:test";
import { sessionSkills } from "./manager";

test("모든 곳의 스킬은 프로젝트·일반 채팅에만 싣고, 일반 채팅에는 Skill 도구만 더한다", () => {
  const base = { sharedSkills: "/p" };
  expect(sessionSkills(base)).toEqual({ plugins: [{ type: "local", path: "/p" }] });
  expect(sessionSkills({ ...base, chatOnly: true }).tools).toEqual(["WebSearch", "WebFetch", "AskUserQuestion", "Skill"]);
  for (const o of [{ untrusted: true as const }, { judge: {} as never }, { chief: {} as never }]) expect(sessionSkills({ ...base, ...o })).toEqual({});
  expect(sessionSkills({ chatOnly: true })).toEqual({});
});
