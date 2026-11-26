import { expect, test } from "bun:test";
import { packSchema } from "./schema";

const base = {
  id: "fin", name: "Fin", description: "", onboarding: [], tabs: [], summary: [],
  mcp: { toss: { command: "npx", args: [], tools: { get_holdings: "read", submit: "commit" } } },
};
const ok = (records: unknown) => packSchema.safeParse({ ...base, records }).success;

test("records: read 등급 도구·5분 이상 주기·1d의 at은 통과한다", () => {
  expect(ok([{ name: "networth", tool: "get_holdings", every: "1d", at: "22:00", pick: { total: "summary.total" } }])).toBe(true);
  expect(ok([{ name: "p", tool: "get_holdings", args: { a: 1 }, every: "5m", pick: {} }])).toBe(true);
});

test("records: read 등급이 아니거나 없는 도구, 5분 미만, 1d가 아닌 at, 잘못된 이름은 거부한다", () => {
  const r = { name: "n", tool: "get_holdings", every: "1h", pick: {} };
  expect(ok([{ ...r, tool: "submit" }])).toBe(false);
  expect(ok([{ ...r, tool: "nope" }])).toBe(false);
  expect(ok([{ ...r, every: "4m" }])).toBe(false);
  expect(ok([{ ...r, every: "10s" }])).toBe(false);
  expect(ok([{ ...r, at: "09:00" }])).toBe(false);
  expect(ok([{ ...r, every: "1d", at: "25:00" }])).toBe(false);
  expect(ok([{ ...r, name: "../x" }])).toBe(false);
});
