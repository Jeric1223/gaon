import { expect, test } from "bun:test";
import { financeRefresh, financeToRequest } from "./financeRequest";
import type { Read } from "./types";

const FX = { baseCurrency: "USD", quoteCurrency: "KRW", rate: 1400 };
const HOLDINGS = { totals: { krw: { marketValue: 1_000_000 }, usd: { marketValue: 100 } }, items: [] };
const POWER = [{ currency: "KRW", cashBuyingPower: 50_000 }, { currency: "USD", cashBuyingPower: 10 }];

function fake(over: Record<string, unknown> = {}) {
  const calls: Array<[string, unknown]> = [];
  const data: Record<string, unknown> = {
    toss_get_exchange_rate: FX,
    toss_get_holdings: HOLDINGS,
    toss_get_buying_power: POWER,
    toss_get_price: [{ symbol: "NVDA", lastPrice: 50, currency: "USD" }],
    ...over,
  };
  const read: Read = async (tool, args) => {
    calls.push([tool, args]);
    const v = data[tool];
    if (v instanceof Error) throw v;
    if (v === undefined) throw new Error(`no fake for ${tool}`);
    return v;
  };
  return { read, calls };
}

test("원화 종목 금액 주문은 환율 조회 없이 그대로 원화 금액이 된다", async () => {
  const { read, calls } = fake();
  const r = await financeToRequest("toss_prepare_order", { symbol: "005930", side: "BUY", orderType: "MARKET", orderAmount: "100000" }, undefined, read);
  expect(r).toMatchObject({ tool: "toss_prepare_order", symbol: "005930", amountKrw: 100_000 });
  expect(calls).toEqual([]);
});

test("달러 종목 수량×지정가는 토스 환율로 원화 환산한다", async () => {
  const { read, calls } = fake();
  const r = await financeToRequest("toss_prepare_order", { symbol: "NVDA", side: "BUY", orderType: "LIMIT", quantity: "2", price: "100.5" }, undefined, read);
  expect(r.amountKrw).toBe(2 * 100.5 * 1400);
  expect(calls).toEqual([["toss_get_exchange_rate", { baseCurrency: "USD", quoteCurrency: "KRW" }]]);
});

test("달러 종목 금액 주문도 환율로 환산한다", async () => {
  const r = await financeToRequest("toss_prepare_order", { symbol: "NVDA", side: "BUY", orderType: "MARKET", orderAmount: "100" }, undefined, fake().read);
  expect(r.amountKrw).toBe(140_000);
});

test("시장가 수량 주문은 현재가를 조회해 금액을 계산한다", async () => {
  const { read, calls } = fake();
  const r = await financeToRequest("toss_prepare_order", { symbol: "NVDA", side: "BUY", orderType: "MARKET", quantity: "3" }, undefined, read);
  expect(r.amountKrw).toBe(3 * 50 * 1400);
  expect(calls.map((c) => c[0])).toEqual(["toss_get_price", "toss_get_exchange_rate"]);
});

test("환율 조회가 실패하면 금액은 NaN(가드가 거부)이다", async () => {
  const r = await financeToRequest("toss_prepare_order", { symbol: "NVDA", orderType: "MARKET", orderAmount: "100" }, undefined, fake({ toss_get_exchange_rate: new Error("down") }).read);
  expect(r.amountKrw).toBeNaN();
});

test("금액을 알 수 없는 인자나 주문 생성이 아닌 도구는 NaN이다", async () => {
  const { read } = fake();
  expect((await financeToRequest("toss_prepare_order", { symbol: "005930" }, undefined, read)).amountKrw).toBeNaN();
  expect((await financeToRequest("toss_prepare_order_cancel", { orderId: "x" }, undefined, read)).amountKrw).toBeNaN();
  expect((await financeToRequest("toss_prepare_order", { symbol: "005930", orderAmount: "-5" }, undefined, read)).amountKrw).toBeNaN();
});

test("제출 직전 새로고침은 토스 순자산(예수금 포함)과 금액을 다시 계산해 채운다", async () => {
  const stale = { tool: "toss_prepare_order", args: { symbol: "NVDA", orderType: "MARKET", orderAmount: "100" }, symbol: "NVDA", amountKrw: 1 };
  const r = await financeRefresh(stale, fake().read);
  expect(r.toss).toEqual({ ok: true, netWorthKrw: 1_000_000 + 100 * 1400 + 50_000 + 10 * 1400 });
  expect(r.amountKrw).toBe(140_000);
});

test("조회가 하나라도 실패하면 toss.ok는 false다", async () => {
  const req = { tool: "toss_prepare_order", args: { symbol: "005930", orderAmount: "1000" }, symbol: "005930", amountKrw: 1000 };
  const r = await financeRefresh(req, fake({ toss_get_holdings: new Error("401") }).read);
  expect(r.toss).toEqual({ ok: false });
});

test("보유·예수금 응답 형태가 예상과 다르면 순자산을 지어내지 않고 ok=false다", async () => {
  const req = { tool: "toss_prepare_order", args: { symbol: "005930", orderAmount: "1000" }, symbol: "005930", amountKrw: 1000 };
  const r = await financeRefresh(req, fake({ toss_get_holdings: { totals: {} } }).read);
  expect(r.toss).toEqual({ ok: false });
});

// C2: 토스는 조건부 주문의 최상위 orderAmount/price를 strip한다. 가드는 토스가 실제로 쓰는 다리 값으로만 금액을 산정해야 한다.
const leg = (orderSide: string, triggerPrice: string, orderPrice?: string) => ({ orderSide, triggerPrice, ...(orderPrice ? { orderPrice } : {}) });
const cond = (over: Record<string, unknown>) => ({ symbol: "005930", type: "SINGLE", orderType: "LIMIT", quantity: "100", ...over });

test("조건부 주문은 최상위 orderAmount/price를 무시하고 다리 금액으로 산정한다", async () => {
  const { read } = fake();
  const r = await financeToRequest("toss_prepare_conditional_order",
    cond({ orderAmount: "1", price: "1", first: leg("BUY", "70000", "70000") }), undefined, read);
  expect(r.amountKrw).toBe(7_000_000);
});

test("OCO는 두 다리 중 큰 금액, OTO는 합으로 산정한다", async () => {
  const { read } = fake();
  const first = leg("BUY", "70000", "70000");
  const second = leg("SELL", "80000", "80000");
  const oco = await financeToRequest("toss_prepare_conditional_order", cond({ type: "OCO", first, second }), undefined, read);
  const oto = await financeToRequest("toss_prepare_conditional_order", cond({ type: "OTO", first, second }), undefined, read);
  expect(oco.amountKrw).toBe(8_000_000);
  expect(oto.amountKrw).toBe(15_000_000);
});

test("MARKET 조건부 주문은 triggerPrice로, 다리 정보가 없으면 NaN으로 닫는다", async () => {
  const { read } = fake();
  const m = await financeToRequest("toss_prepare_conditional_order", cond({ orderType: "MARKET", first: leg("BUY", "70000") }), undefined, read);
  expect(m.amountKrw).toBe(7_000_000);
  const none = await financeToRequest("toss_prepare_conditional_order", cond({}), undefined, read);
  expect(none.amountKrw).toBeNaN();
});

test("일반 주문은 quantity와 orderAmount를 함께 주거나 LIMIT에 orderAmount를 주면 NaN이다", async () => {
  const { read } = fake();
  const both = await financeToRequest("toss_prepare_order", { symbol: "005930", orderType: "MARKET", quantity: "1", orderAmount: "100" }, undefined, read);
  const limit = await financeToRequest("toss_prepare_order", { symbol: "005930", orderType: "LIMIT", orderAmount: "100" }, undefined, read);
  expect(both.amountKrw).toBeNaN();
  expect(limit.amountKrw).toBeNaN();
});
