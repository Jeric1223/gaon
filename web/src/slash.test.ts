import { expect, test } from "bun:test";
import { filterCommands, resumable, resumeQuery, slashQuery, goalQuery, issueGoal } from "./slash";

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

test("resumeQuery는 /resume 뒤의 글을 검색어로, 다른 글은 null", () => {
  expect(resumeQuery("/resume")).toBe("");
  expect(resumeQuery("/resume ")).toBe("");
  expect(resumeQuery("/resume 배포 설정")).toBe("배포 설정");
  expect(resumeQuery("/resumes")).toBeNull();
  expect(resumeQuery("/res")).toBeNull();
  expect(resumeQuery("/resume a\nb")).toBeNull();
});

test("resumable은 이미 탭으로 열린 세션을 빼고 제목으로 거른다", () => {
  const list = [
    { id: "a", title: "배포 설정", updatedAt: 3 },
    { id: "b", title: "로그인 버그", updatedAt: 2 },
    { id: "c", title: "배포 스크립트", updatedAt: 1 },
  ];
  expect(resumable(list, "배포", new Set(["a"])).map((x) => x.id)).toEqual(["c"]);
  expect(resumable(list, "", new Set()).map((x) => x.id)).toEqual(["a", "b", "c"]);
});

test("/goal 뒤의 글이 목표다", () => {
  expect(goalQuery("/goal 할 일")).toBe("할 일");
  expect(goalQuery("/goal ")).toBe("");
  expect(goalQuery("/goals x")).toBeNull();
  expect(goalQuery("goal x")).toBeNull();
});

test("목표로 옮긴 글은 번호가 PR이면 PR이라고 쓴다", () => {
  const base = { number: 3, title: "제목", body: "본문" };
  expect(issueGoal({ ...base, url: "https://github.com/a/b/issues/3" })).toBe("이슈 #3: 제목\nhttps://github.com/a/b/issues/3\n\n본문");
  expect(issueGoal({ ...base, url: "https://github.com/a/b/pull/3" })).toStartWith("PR #3: 제목");
});
