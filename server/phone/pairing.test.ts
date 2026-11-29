import { expect, test } from "bun:test";
import { Pairing } from "./pairing";

test("티켓은 한 번만 쓸 수 있다", () => {
  const p = new Pairing(() => 0);
  const { ticket } = p.issue();
  expect(p.redeem(ticket)).not.toBeNull();
  expect(p.redeem(ticket)).toBeNull();
});

test("15분이 지나면 만료된다", () => {
  let now = 0;
  const p = new Pairing(() => now);
  const { ticket, expiresAt } = p.issue();
  expect(expiresAt).toBe(15 * 60_000);
  now = 15 * 60_000 + 1;
  expect(p.redeem(ticket)).toBeNull();
});

test("모르는 티켓은 거부한다", () => {
  expect(new Pairing(() => 0).redeem("nope")).toBeNull();
});

test("티켓을 새로 발급해도 이전 티켓은 유효하다(여러 기기를 연달아 붙일 수 있다)", () => {
  const p = new Pairing(() => 0);
  const a = p.issue().ticket;
  const b = p.issue().ticket;
  expect(a).not.toBe(b);
  expect(p.redeem(a)).not.toBeNull();
  expect(p.redeem(b)).not.toBeNull();
});

test("pending이 있는지 알려 준다(리스너를 열지 판단용)", () => {
  const p = new Pairing(() => 0);
  expect(p.pending()).toBe(false);
  p.issue();
  expect(p.pending()).toBe(true);
});

test("터미널 허용 여부가 티켓에 실려 redeem 결과로 나온다(기본은 허용 안 함)", () => {
  const p = new Pairing(() => 0);
  expect(p.redeem(p.issue().ticket)).toEqual({ terminal: false });
  expect(p.redeem(p.issue({ terminal: true }).ticket)).toEqual({ terminal: true });
});
