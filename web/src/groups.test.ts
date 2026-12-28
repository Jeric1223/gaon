import { beforeEach, expect, test } from "bun:test";
import { groupNames, groupedWorkspaces, useGroups } from "./groups";

const ws = (...dirs: string[]) => dirs.map((dir) => ({ dir }));
const g = () => useGroups.getState();

beforeEach(() => useGroups.setState({ groupOf: {}, folded: [], order: [] }));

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

test("끌어서 바꾼 순서를 지키고, 새로 연 폴더는 뒤에 온다", () => {
  const dirs = ["/a", "/b", "/c"];
  g().reorder("/c", "/a", false, dirs);
  const shown = (...open: string[]) => groupedWorkspaces(ws(...open), g().groupOf, g().order).rest.map((w) => w.dir);
  expect(shown(...dirs)).toEqual(["/c", "/a", "/b"]);
  expect(shown("/a", "/b", "/c", "/new")).toEqual(["/c", "/a", "/b", "/new"]);
  g().reorder("/c", "/b", true, dirs);
  expect(shown(...dirs)).toEqual(["/a", "/b", "/c"]);
});

test("닫아 둔 폴더는 다시 열어도 정한 자리에 온다", () => {
  g().reorder("/b", "/a", false, ["/a", "/b"]);
  g().reorder("/c", "/a", true, ["/a", "/c"]);
  expect(groupedWorkspaces(ws("/a", "/b", "/c"), {}, g().order).rest.map((w) => w.dir)).toEqual(["/b", "/a", "/c"]);
});

test("그룹 안에서도 순서를 지킨다", () => {
  g().assign("/a", "회사");
  g().assign("/b", "회사");
  g().reorder("/b", "/a", false, ["/a", "/b"]);
  expect(groupedWorkspaces(ws("/a", "/b"), g().groupOf, g().order).groups[0]!.items.map((w) => w.dir)).toEqual(["/b", "/a"]);
});
