import { beforeEach, expect, test } from "bun:test";
import { groupNames, groupedWorkspaces, useGroups } from "./groups";

const ws = (...dirs: string[]) => dirs.map((dir) => ({ dir }));
const g = () => useGroups.getState();

beforeEach(() => useGroups.setState({ groupOf: {}, folded: [] }));

test("그룹에 넣은 폴더는 이름순 그룹으로 묶고 나머지는 따로 둔다", () => {
  g().assign("/a", "회사 프로젝트");
  g().assign("/c", "개별 프로젝트");
  expect(groupedWorkspaces(ws("/a", "/b", "/c"), g().groupOf)).toEqual({
    groups: [{ name: "개별 프로젝트", items: ws("/c") }, { name: "회사 프로젝트", items: ws("/a") }],
    rest: ws("/b"),
  });
});

test("열린 폴더가 없는 그룹은 보이지 않지만 고를 수는 있다", () => {
  g().assign("/a", "회사");
  expect(groupedWorkspaces(ws("/b"), g().groupOf).groups).toEqual([]);
  expect(groupNames(g().groupOf)).toEqual(["회사"]);
});

test("빼거나 이름을 비우면 그룹에서 나간다", () => {
  g().assign("/a", "회사");
  g().assign("/b", "회사");
  g().assign("/a", null);
  g().assign("/b", "  ");
  expect(g().groupOf).toEqual({});
});

test("이름을 바꾸면 소속과 접힘이 따라간다", () => {
  g().assign("/a", "회사");
  g().toggle("회사");
  g().rename("회사", " 업무 ");
  expect(g().groupOf).toEqual({ "/a": "업무" });
  expect(g().folded).toEqual(["업무"]);
});

test("그룹을 풀면 폴더는 남고 소속만 사라진다", () => {
  g().assign("/a", "회사");
  g().assign("/b", "개인");
  g().toggle("회사");
  g().dissolve("회사");
  expect(g().groupOf).toEqual({ "/b": "개인" });
  expect(g().folded).toEqual([]);
});
