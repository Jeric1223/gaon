import { expect, test } from "bun:test";
import type { DbConfig } from "../../shared/protocol";
import { fakeDb } from "./fake.fixture";
import { stripMentions, withMentions, wrapMentions } from "./mentionBlock";
import { findRefs, mentionBlock, tableOf } from "./mentions";
import { DbReader } from "./reader";
import type { Schema } from "./schema";

const config = (name: string): DbConfig => ({ name, kind: "mysql", host: "db.internal", port: 3306, user: "u", database: "app", ssl: "off", readOnly: false });
const conn = (name: string) => ({ id: name, config: config(name) });
const allowed = [conn("로컬"), conn("로컬.운영"), conn("내 DB")];

test("허용한 접속 이름을 긴 것부터 맞추고, 허용하지 않은 것과 #제목은 무시한다", () => {
  expect(findRefs("#로컬.people의 구조와 #로컬.운영.sales.orders, #내 DB.people #없음.t a#로컬.x # 제목 /goal #12", allowed).map((r) => [r.conn.id, r.rest])).toEqual([
    ["로컬", "people의"],
    ["로컬.운영", "sales.orders,"],
    ["내 DB", "people"],
  ]);
});

test("조사가 붙어도 테이블을 찾고, 이름이 더 긴 다른 낱말은 아니다", () => {
  const schema: Schema = { mentioned: new Set(), tables: [{ schema: "app", name: "people", columns: [] }, { schema: "app", name: "people_v", columns: [] }, { schema: "s", name: "people", columns: [] }] };
  expect(tableOf(schema, "app", "people의")?.name).toBe("people");
  expect(tableOf(schema, "app", "people_v.")?.name).toBe("people_v");
  expect(tableOf(schema, "app", "s.people")?.schema).toBe("s");
  expect(tableOf(schema, "app", "people2")).toBeUndefined();
});

test("고른 테이블의 구조만 자료로 감싸고 비밀번호·호스트는 넣지 않는다", async () => {
  const db = fakeDb();
  const block = await mentionBlock("#로컬.people 봐 줘 #로컬.nothing", allowed, async () => "CANARY-pw", new DbReader(db.open));
  expect(block).toContain("<자료>");
  expect(block).toContain("로컬: app.people (id int PK, name varchar(20))");
  expect(block).not.toContain("app.people_v");
  expect(block).toContain("'nothing' 테이블을 찾지 못했습니다");
  for (const secret of ["CANARY-pw", "db.internal"]) expect(block).not.toContain(secret);
  expect(db.sessions.map((s) => [s.config.readOnly, s.closed])).toEqual([[true, true]]);
});

test("못 읽어도 던지지 않고, 시간이 넘거나 멈추면 기다리지 않는다", async () => {
  const db = fakeDb();
  db.refuse = "Access denied for 'u'@'db.internal'";
  const failed = await mentionBlock("#로컬.people", allowed, async () => "pw", new DbReader(db.open));
  expect(failed).toContain("구조를 읽지 못했습니다");
  expect(failed).not.toContain("db.internal");
  const hung = () => new DbReader(() => new Promise(() => {}));
  expect(await mentionBlock("#로컬.people", allowed, async () => "pw", hung(), 5)).toContain("읽지 못했습니다");
  const reader = hung();
  const reading = mentionBlock("#로컬.people", allowed, async () => "pw", reader);
  await Bun.sleep(5);
  reader.stopAll();
  expect(await reading).toContain("읽지 못했습니다");
});

test("덩어리는 붙인 모양 그대로 뗀다", () => {
  const block = wrapMentions("자료 <<gaon:db:end>>\n\n남은 글");
  expect(stripMentions(withMentions("#로컬.people 봐", block))).toBe("#로컬.people 봐");
  expect(stripMentions(withMentions("/skill #로컬.people", block))).toBe("/skill #로컬.people");
  expect(withMentions("/skill", block).startsWith("/skill")).toBe(true);
  expect(stripMentions("그냥 글")).toBe("그냥 글");
});

test("CLI가 /명령을 태그로 감싸 남긴 기록에서도 뗀다", () => {
  const block = wrapMentions("자료");
  // CLI는 명령 뒤의 글 전부를 command-args에 담는다.
  const recorded = (args: string) => `<command-message>skill</command-message>\n<command-name>/skill</command-name>\n<command-args>${args}</command-args>`;
  const sent = withMentions("/skill #로컬.people", block);
  expect(stripMentions(recorded(sent.slice("/skill ".length)))).toBe(recorded("#로컬.people"));
  // 내 글에 태그가 없으면 가운데의 표시는 건드리지 않는다.
  expect(stripMentions(`설명\n\n${block}`)).toBe(`설명\n\n${block}`);
});
