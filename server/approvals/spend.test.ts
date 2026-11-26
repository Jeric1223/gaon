import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { SpendLedger } from "./spend";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "spend-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const DAY = 86_400_000;

test("최근 7일 합계만 센다", async () => {
  const l = new SpendLedger(tmp);
  const now = Date.parse("2026-11-26T00:00:00Z");
  await l.record(100, now - 8 * DAY);
  await l.record(200, now - 6 * DAY);
  await l.record(300, now - 1000);
  expect(l.weekTotal(now)).toBe(500);
});

test("재시작 후에도 유지된다", async () => {
  const now = Date.now();
  await new SpendLedger(tmp).record(700, now);
  expect(new SpendLedger(tmp).weekTotal(now)).toBe(700);
});

test("파일이 깨졌으면 한도를 못 믿으므로 Infinity(fail closed)", async () => {
  await Bun.write(path.join(tmp, "spend.json"), "{broken");
  expect(new SpendLedger(tmp).weekTotal()).toBe(Infinity);
});

test("유한하지 않은 금액은 기록을 거부", async () => {
  await expect(new SpendLedger(tmp).record(NaN)).rejects.toThrow();
});

// I4: 파일이 손상/변조돼도 한도가 느슨해지면 안 된다.
test("항목 형태가 틀린 spend.json은 Infinity (fail closed)", async () => {
  for (const bad of ['{}', '[{"at":1,"amountKrw":null}]', `[{"at":${Date.now()},"amountKrw":"5000000"}]`]) {
    await Bun.write(path.join(tmp, "spend.json"), bad);
    expect(new SpendLedger(tmp).weekTotal()).toBe(Infinity);
  }
});

test("두 인스턴스가 같은 파일에 기록해도 서로의 기록을 덮어쓰지 않는다", async () => {
  const a = new SpendLedger(tmp);
  const b = new SpendLedger(tmp);
  await a.record(600_000);
  await b.record(600_000);
  expect(new SpendLedger(tmp).weekTotal()).toBe(1_200_000);
});
