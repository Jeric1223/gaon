import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoadedPack } from "../../shared/pack";
import { openWorkspace, type Workspace } from "../workspace/workspace";
import { financeGuard } from "./finance";
import { getGuard, type CommitRequest } from "./index";

let tmp: string;
let dir: string;
const pack: LoadedPack = { dir: "", manifest: { id: "d", name: "D", description: "", onboarding: [], tabs: [], summary: [] } };

const RULES = {
  guardrails: {
    auto_submit: false,
    max_order_krw: 500000,
    max_week_krw: 1000000,
    never_auto_buy: ["KORU", "TQQQ", "SOXL", "NVDL", "SQQQ"],
    halt_if: ["토스 조회 실패", "직전 점검 대비 순자산 −10% 이상", "rules.json과 원본 파일 숫자 불일치"],
  },
};
const CSV =
  "date,time,check,symbol,qty,price,currency,value_krw,fx\n" +
  "2026-11-19,09:07,자동 주간 점검,VOO,1,1,USD,6000000,1300\n" +
  "2026-11-19,09:07,자동 주간 점검,XLV,1,1,USD,4000000,1300\n";

async function touch(rel: string, content: string, mtime: Date) {
  const p = path.join(dir, rel);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, content);
  await utimes(p, mtime, mtime);
}

async function setup(opts: { rules?: string | null; rulesAt?: Date } = {}): Promise<Workspace> {
  const old = new Date("2026-11-20T00:00:00Z");
  const fresh = new Date("2026-11-25T00:00:00Z");
  await touch("portfolio.md", "p", old);
  await touch("goals.md", "g", old);
  await touch("automation/snapshots.csv", CSV, fresh);
  if (opts.rules !== null) await touch("automation/rules.json", opts.rules ?? JSON.stringify(RULES), opts.rulesAt ?? fresh);
  return openWorkspace(dir, pack);
}

const req = (o: Partial<CommitRequest> = {}): CommitRequest => ({
  tool: "toss_submit_prepared_order",
  args: {},
  symbol: "VOO",
  amountKrw: 100000,
  toss: { ok: true, netWorthKrw: 10_000_000 },
  ...o,
});

beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "guard-"));
  dir = path.join(tmp, "ws");
  await mkdir(dir);
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

test("정상 요청은 통과", async () => {
  expect(await financeGuard.check(req(), await setup(), 0)).toEqual({ ok: true });
});

test("1회 한도: 500000 통과, 500001 거부", async () => {
  const ws = await setup();
  expect((await financeGuard.check(req({ amountKrw: 500000 }), ws, 0)).ok).toBe(true);
  expect((await financeGuard.check(req({ amountKrw: 500001 }), ws, 0)).ok).toBe(false);
});

test("주간 한도: 600000 + 400000 통과, 400001 거부", async () => {
  const ws = await setup();
  expect((await financeGuard.check(req({ amountKrw: 400000 }), ws, 600000)).ok).toBe(true);
  expect((await financeGuard.check(req({ amountKrw: 400001 }), ws, 600000)).ok).toBe(false);
});

test("never_auto_buy 종목은 거부 (대소문자 무관)", async () => {
  const ws = await setup();
  expect((await financeGuard.check(req({ symbol: "KORU" }), ws, 0)).ok).toBe(false);
  expect((await financeGuard.check(req({ symbol: "tqqq" }), ws, 0)).ok).toBe(false);
});

test("금액이 0 이하이거나 NaN이면 거부", async () => {
  const ws = await setup();
  for (const amountKrw of [0, -1, NaN]) expect((await financeGuard.check(req({ amountKrw }), ws, 0)).ok).toBe(false);
});

test("rules.json이 portfolio/goals보다 오래되면 거부 + 사유", async () => {
  const ws = await setup({ rulesAt: new Date("2026-11-10T00:00:00Z") });
  const r = await financeGuard.check(req(), ws, 0);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.reasons.join(" ")).toContain("점검을 먼저 돌려 주세요");
});

test("rules.json 없음 → 거부", async () => {
  expect((await financeGuard.check(req(), await setup({ rules: null }), 0)).ok).toBe(false);
});

test("rules.json 깨진 JSON → 거부", async () => {
  expect((await financeGuard.check(req(), await setup({ rules: "{not json" }), 0)).ok).toBe(false);
});

test("guardrails 필드 없음/불완전 → 거부", async () => {
  expect((await financeGuard.check(req(), await setup({ rules: "{}" }), 0)).ok).toBe(false);
});

test("guardrails 불완전(max_order_krw 누락) → 거부", async () => {
  const partial = { guardrails: { ...RULES.guardrails, max_order_krw: undefined } };
  expect((await financeGuard.check(req(), await setup({ rules: JSON.stringify(partial) }), 0)).ok).toBe(false);
});

test("halt_if에 모르는 문구 → 거부", async () => {
  const rules = { guardrails: { ...RULES.guardrails, halt_if: [...RULES.guardrails.halt_if, "달이 보름달이면"] } };
  const r = await financeGuard.check(req(), await setup({ rules: JSON.stringify(rules) }), 0);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.reasons.join(" ")).toContain("달이 보름달이면");
});

test("halt_if: 토스 조회 실패 / 정보 없음 → 거부", async () => {
  const ws = await setup();
  expect((await financeGuard.check(req({ toss: { ok: false } }), ws, 0)).ok).toBe(false);
  expect((await financeGuard.check(req({ toss: undefined }), ws, 0)).ok).toBe(false);
});

test("halt_if: 직전 점검 대비 순자산 −10%: 9% 하락은 통과, 10% 하락은 거부", async () => {
  const ws = await setup(); // 직전 합계 10,000,000
  expect((await financeGuard.check(req({ toss: { ok: true, netWorthKrw: 9_100_000 } }), ws, 0)).ok).toBe(true);
  expect((await financeGuard.check(req({ toss: { ok: true, netWorthKrw: 9_000_000 } }), ws, 0)).ok).toBe(false);
});

test("순자산을 모르면 거부 (fail closed)", async () => {
  const ws = await setup();
  expect((await financeGuard.check(req({ toss: { ok: true } }), ws, 0)).ok).toBe(false);
});

test("getGuard: 이름 없음/모르는 이름은 모든 commit을 거부, finance는 등록됨", async () => {
  const ws = await setup();
  expect((await getGuard(undefined).check(req(), ws, 0)).ok).toBe(false);
  expect((await getGuard("nope").check(req(), ws, 0)).ok).toBe(false);
  expect(getGuard("finance")).toBe(financeGuard);
});

// I3: halt_if 문구의 임계값·종류를 실제로 해석한다. 해석 못 하면 막는다.
const withHalt = (...halt_if: string[]) => JSON.stringify({ guardrails: { ...RULES.guardrails, halt_if } });

test("halt_if '순자산 −5%'는 문구의 임계값으로 판정한다 (7% 하락 → 거부)", async () => {
  const ws = await setup({ rules: withHalt("직전 점검 대비 순자산 −5% 이상") });
  expect((await financeGuard.check(req({ toss: { ok: true, netWorthKrw: 9_300_000 } }), ws, 0)).ok).toBe(false);
  expect(await financeGuard.check(req({ toss: { ok: true, netWorthKrw: 9_600_000 } }), ws, 0)).toEqual({ ok: true });
});

test("halt_if 순자산 조건에 퍼센트가 없으면 해석할 수 없어 거부한다", async () => {
  const ws = await setup({ rules: withHalt("순자산이 크게 줄면") });
  expect((await financeGuard.check(req(), ws, 0)).ok).toBe(false);
});

test("halt_if rules.json 조건은 '불일치'일 때만 신선도 검사로 갈음한다", async () => {
  expect((await financeGuard.check(req(), await setup({ rules: withHalt("rules.json 수정 시") }), 0)).ok).toBe(false);
  expect(await financeGuard.check(req(), await setup({ rules: withHalt("rules.json과 원본 파일 숫자 불일치") }), 0)).toEqual({ ok: true });
});
