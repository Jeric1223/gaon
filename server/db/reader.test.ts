import { expect, test } from "bun:test";
import type { DbConfig } from "../../shared/protocol";
import type { OpenDb } from "./driver";
import { fakeDb } from "./fake.fixture";
import { DbReader, READ_LIMITS } from "./reader";

const config: DbConfig = { name: "로컬", kind: "mysql", host: "h", port: 3306, user: "u", database: "app", ssl: "off", readOnly: false };

test("조회마다 읽기 전용 세션을 새로 열고 닫는다", async () => {
  const db = fakeDb();
  const reader = new DbReader(db.open);
  const r = await reader.query(config, "pw", "SELECT 1");
  await reader.query(config, "pw", "SELECT 1");
  expect(r).toMatchObject({ rows: 2, cut: [], text: '["id","name"]\n["1",null]\n["2",""]' });
  expect(db.sessions.map((s) => [s.config.readOnly, s.closed])).toEqual([[true, true], [true, true]]);
});

test("100행·한 칸·전체 글자 제한을 넘으면 잘랐다고 알리고 남은 결과를 취소한다", async () => {
  expect(READ_LIMITS).toEqual({ rows: 100, cell: 1000, total: 50_000, ms: 30_000 });
  const db = fakeDb();
  const many = await new DbReader(db.open).query(config, "pw", "SELECT rows 300");
  expect([many.rows, many.cut, db.sessions[0]!.log]).toEqual([100, ["처음 100행까지만 받았습니다"], ["cancel"]]);
  const cell = await new DbReader(db.open, { ...READ_LIMITS, cell: 2 }).query(config, "pw", "SELECT rows 1");
  expect(cell.text).toContain('["1","이름…"]');
  expect(cell.cut).toEqual(["2자를 넘는 칸은 잘랐습니다"]);
  const total = await new DbReader(db.open, { ...READ_LIMITS, total: 60 }).query(config, "pw", "SELECT rows 50");
  expect(total.text.length).toBeLessThanOrEqual(60);
  expect(total.rows).toBeLessThan(50);
  expect(total.cut[0]).toContain("전체 60자");
});

test("시간 초과·중단 신호·stopAll은 쿼리를 취소하고 세션을 닫는다", async () => {
  const stops: [number, (r: DbReader, c: AbortController) => void, string][] = [
    [20, () => {}, "0.02초가 지나"],
    [30_000, (_r, c) => c.abort(), "응답을 멈춰"],
    [30_000, (r) => r.stopAll(), "응답을 멈춰"],
  ];
  for (const [ms, stop, why] of stops) {
    const db = fakeDb();
    const reader = new DbReader(db.open, { ...READ_LIMITS, ms });
    const abort = new AbortController();
    const got = reader.query(config, "pw", "SELECT slow", abort.signal);
    got.catch(() => {});
    await Bun.sleep(5);
    stop(reader, abort);
    await expect(got).rejects.toThrow(why);
    expect([db.sessions[0]!.log, db.sessions[0]!.closed]).toEqual([["cancel"], true]);
  }
});

test("접속하는 중에 멈추면 열리자마자 닫고 실행하지 않는다", async () => {
  const db = fakeDb();
  let release = () => {};
  const slow: OpenDb = (c, p) => new Promise<void>((r) => (release = r)).then(() => db.open(c, p));
  const reader = new DbReader(slow);
  const got = reader.query(config, "pw", "SELECT 1");
  got.catch(() => {});
  await Bun.sleep(5);
  reader.stopAll();
  await expect(got).rejects.toThrow("응답을 멈춰");
  release();
  await Bun.sleep(5);
  expect([db.sessions[0]!.ran, db.sessions[0]!.closed]).toEqual([[], true]);
});
