import { expect, test } from "bun:test";
import type { DbConnection } from "../../shared/protocol";
import { hashItems, hashNeeds, hashQuery, insertHash } from "./dbMention";
import { treeKey } from "./db/store";

const q = (text: string, caret = text.length) => hashQuery(text, caret)?.query ?? null;

test("맨 앞이나 공백 뒤의 #단어만 목록을 연다", () => {
  expect(q("#")).toBe("");
  expect(q("이 #로컬.peo")).toBe("로컬.peo");
  expect(q("#로컬.people 다음", 4)).toBe("로컬.");
  for (const not of ["a#b", "# 제목", "## 제목", "/goal #12", " /goal 이슈 #12", "#로컬.people "]) expect(q(not)).toBeNull();
  expect(q("/goals #a")).toBe("a");
});

const c: DbConnection = { id: "c", name: "로컬", kind: "postgres", host: "h", port: 1, user: "u", database: "app", ssl: "off", readOnly: false, hasPassword: true };
const source = {
  connections: [c],
  tree: {
    [treeKey("c")]: { items: [{ name: "public" }, { name: "sales" }] },
    [treeKey("c", "public")]: { items: [{ name: "people" }, { name: "people_v", view: true as const }] },
    [treeKey("c", "sales")]: { items: [{ name: "orders" }] },
  },
};
const labels = (query: string) => hashItems(query, source).map((i) => i.label);

test("접속과 기본 스키마의 테이블을 보이고, 다른 스키마는 골라 들어간다", () => {
  expect(labels("")).toEqual(["로컬.", "로컬.people", "로컬.people_v"]);
  expect(labels("peo")).toEqual(["로컬.people", "로컬.people_v"]);
  expect(labels("로컬.")).toEqual(["로컬.people", "로컬.people_v", "로컬.sales."]);
  expect(labels("로컬.sales.")).toEqual(["로컬.sales.orders"]);
  expect(hashItems("", { connections: [], tree: {} })).toEqual([]);
});

test("필요한 구조만 더 받는다", () => {
  expect(hashNeeds("", { connections: [c], tree: {} })).toEqual([{ connId: "c" }, { connId: "c", schema: "public" }]);
  expect(hashNeeds("", source)).toEqual([]);
  expect(hashNeeds("로컬.sales.", { connections: [c], tree: { [treeKey("c")]: source.tree[treeKey("c")]! } })).toEqual([{ connId: "c", schema: "public" }, { connId: "c", schema: "sales" }]);
});

test("테이블은 공백을 붙여 넣고 접속은 이어서 고르게 둔다", () => {
  expect(insertHash("보기 #peo", { start: 3, query: "peo" }, "로컬.people")).toEqual({ text: "보기 #로컬.people ", caret: 14 });
  expect(insertHash("#", { start: 0, query: "" }, "로컬.")).toEqual({ text: "#로컬.", caret: 4 });
});
