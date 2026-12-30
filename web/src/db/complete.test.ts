import { expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { MySQL, sql } from "@codemirror/lang-sql";
import { EditorState } from "@codemirror/state";
import type { DbConnection } from "../../../shared/protocol";
import { sqlCompletion } from "./complete";
import { treeKey, useDb } from "./store";

const conn: DbConnection = { id: "c1", name: "로컬", kind: "mysql", host: "h", port: 1, user: "u", database: "app", ssl: "off", readOnly: false, hasPassword: true };
useDb.setState({
  tree: {
    [treeKey("c1")]: { items: [{ name: "app" }] },
    [treeKey("c1", "app")]: { items: [{ name: "people" }, { name: "orders" }] },
    [treeKey("c1", "app", "people")]: { items: [{ name: "nickname" }] },
  },
});

/** "|" 자리에서 띄운 목록의 이름들. */
async function labels(text: string, explicit = false) {
  const pos = text.indexOf("|");
  const state = EditorState.create({ doc: text.replace("|", ""), extensions: sql({ dialect: MySQL }) });
  return (await sqlCompletion(conn)(new CompletionContext(state, pos, explicit)))?.options.map((o) => o.label) ?? [];
}

test("FROM 뒤에서는 아무것도 치지 않아도 테이블만 보인다", async () => {
  const list = await labels("SELECT * FROM |");
  expect(list).toEqual(expect.arrayContaining(["people", "orders"]));
  expect(list).not.toContain("SELECT");
});

test("점 뒤에서는 그 테이블의 칸, 별칭도 알아본다", async () => {
  expect(await labels("SELECT p.| FROM people p")).toEqual(["nickname"]);
});

test("그 밖의 자리에서는 키워드도 함께 보이고, 빈 자리에서는 저절로 뜨지 않는다", async () => {
  expect(await labels("SEL|")).toContain("SELECT");
  expect(await labels("SELECT 1 |")).toEqual([]);
});
