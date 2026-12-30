import { expect, test } from "bun:test";
import { hide } from "./hide";
import { mentions, renderSchema, type SchemaTable } from "./schema";
import { parseSqlAnswer } from "./writer";

const table = (name: string, columns = 3): SchemaTable => ({ schema: "app", name, columns: Array.from({ length: columns }, (_, i) => ({ name: `col_${i}`, type: "int", ...(i === 0 ? { pk: true as const } : {}) })) });

test("이름은 낱말로 나온 것만 언급이다", () => {
  expect([mentions("select * from `orders`", "orders"), mentions("app.orders의 합", "Orders"), mentions("orders_old", "orders"), mentions("주문 테이블", "주문")]).toEqual([true, true, false, true]);
});

test("다 들어가면 그대로, 넘치면 테이블 이름과 언급된 테이블의 칸을 먼저 싣고 일부라고 알린다", () => {
  const tables = [table("aaa", 40), table("bbb", 40), table("zzz", 3)];
  const schema = { tables, mentioned: new Set(["app.zzz"]) };
  expect(renderSchema(schema)).toMatchObject({ partial: false });
  const cut = renderSchema(schema, 200);
  expect(cut.partial).toBe(true);
  expect(cut.text.length).toBeLessThanOrEqual(200);
  expect(cut.text).toStartWith("테이블 전체: app.aaa, app.bbb, app.zzz");
  expect(cut.text).toContain("app.zzz (col_0 int PK");
  expect(cut.text).not.toContain("app.aaa (");
  expect(renderSchema({ ...schema, cut: true }).partial).toBe(true);
});

test("오류 글의 비밀번호·호스트·IP·사용자를 낱말 단위로 가린다", () => {
  const out = hide("user 'root'@'172.17.0.1' pw s3cret-pw at db.local, rootless 그대로, fe80::1 도, id::text 그대로", { host: "db.local", user: "root" }, "s3cret-pw");
  expect(out).toBe("user '(가림)'@'(가림)' pw (가림) at (가림), rootless 그대로, (가림) 도, id::text 그대로");
});

test("답에 SQL 블록이 있으면 SQL, 없으면 설명", () => {
  expect(parseSqlAnswer("고쳤습니다\n```sql\nSELECT 1\n```")).toEqual({ sql: "SELECT 1" });
  expect(parseSqlAnswer("```\nSELECT 2\n```")).toEqual({ sql: "SELECT 2" });
  expect(parseSqlAnswer("설명입니다. `SELECT`를 씁니다")).toEqual({ explain: "설명입니다. `SELECT`를 씁니다" });
});
