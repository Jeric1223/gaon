import type { CommitRequest, Read } from "./types";

const ORDER_TOOLS = new Set(["toss_prepare_order", "toss_prepare_conditional_order"]);

const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
const positive = (n: number) => (Number.isFinite(n) && n > 0 ? n : NaN);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

// toss_prepare_order 설명: 국내는 6자리 코드, 미국은 티커. 6자리가 아니면 달러로 보고 환산한다(영숫자 국내 코드는 과대 추정 쪽이라 안전하다).
const isKrw = (symbol: string) => /^\d{6}$/.test(symbol);

async function usdKrw(read: Read): Promise<number> {
  return positive(num(obj(await read("toss_get_exchange_rate", { baseCurrency: "USD", quoteCurrency: "KRW" })).rate));
}

/** 조건부 주문 한 다리의 금액: quantity × 체결 상한 가격(orderPrice, 트리거 가격 중 큰 값). 모르면 NaN. */
function legAmount(qty: number, leg: unknown): number {
  const l = obj(leg);
  const price = Math.max(positive(num(l.orderPrice)) || 0, positive(num(l.triggerPrice)) || 0);
  return price > 0 ? qty * price : NaN;
}

/** 주문 금액(종목 통화 기준). 알 수 없으면 NaN. 토스가 실제로 읽는 필드만 쓴다(최상위 orderAmount/price는 조건부 주문에서 strip된다). */
async function localAmount(tool: string, args: Record<string, unknown>, symbol: string, read: Read): Promise<number> {
  const qty = positive(num(args.quantity));
  if (tool === "toss_prepare_conditional_order") {
    const legs = [args.first, ...(args.type === "SINGLE" ? [] : [args.second])].map((l) => legAmount(qty, l));
    if (args.type === "SINGLE") return legs[0]!;
    if (args.type === "OCO") return Math.max(...legs);
    if (args.type === "OTO") return legs[0]! + legs[1]!;
    return NaN;
  }
  const marketOrder = String(args.orderType).toUpperCase() === "MARKET";
  if (args.orderAmount !== undefined) {
    if (args.quantity !== undefined || !marketOrder) return NaN;
    return positive(num(args.orderAmount));
  }
  if (Number.isNaN(qty)) return NaN;
  let price = positive(num(args.price));
  if (Number.isNaN(price) && marketOrder) {
    const rows = await read("toss_get_price", { symbols: [symbol] });
    const row = Array.isArray(rows) ? rows.find((r) => obj(r).symbol === symbol) : undefined;
    price = positive(num(obj(row).lastPrice));
  }
  return qty * price;
}

/** prepare 호출을 승인 요청으로 바꾼다. 금액을 확정할 수 없으면 amountKrw는 NaN이고 가드가 거부한다(fail closed). */
export async function financeToRequest(tool: string, args: Record<string, unknown>, _preview: unknown, read: Read): Promise<CommitRequest> {
  const symbol = typeof args.symbol === "string" ? args.symbol : undefined;
  const req: CommitRequest = { tool, args, symbol, amountKrw: NaN };
  if (!ORDER_TOOLS.has(tool) || !symbol) return req;
  try {
    const amount = await localAmount(tool, args, symbol, read);
    req.amountKrw = isKrw(symbol) ? amount : amount * (await usdKrw(read));
  } catch {
    req.amountKrw = NaN;
  }
  return req;
}

/** 토스 순자산(원): 보유 평가액 + 예수금, 달러는 같은 시각 환율로 환산. 형태가 다르면 throw. */
async function netWorthKrw(read: Read): Promise<number> {
  const [fx, holdings, power] = await Promise.all([
    usdKrw(read),
    read("toss_get_holdings", {}),
    read("toss_get_buying_power", {}),
  ]);
  const totals = obj(obj(holdings).totals);
  const krw = num(obj(totals.krw).marketValue);
  const usd = num(obj(totals.usd).marketValue);
  const cash = (cur: string) => num(obj(Array.isArray(power) ? power.find((p) => obj(p).currency === cur) : undefined).cashBuyingPower);
  const sum = krw + usd * fx + cash("KRW") + cash("USD") * fx;
  if (!Number.isFinite(sum)) throw new Error("토스 응답 형태를 해석할 수 없습니다");
  return sum;
}

/** 제출 직전: 금액을 최신 환율·가격으로 다시 계산하고 토스 상태(조회 성공 여부, 순자산)를 채운다. */
export async function financeRefresh(req: CommitRequest, read: Read): Promise<CommitRequest> {
  const fresh = await financeToRequest(req.tool, req.args, undefined, read);
  try {
    return { ...fresh, toss: { ok: true, netWorthKrw: await netWorthKrw(read) } };
  } catch {
    return { ...fresh, toss: { ok: false } };
  }
}
