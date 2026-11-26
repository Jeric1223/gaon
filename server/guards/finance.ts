import { financeRefresh, financeToRequest } from "./financeRequest";
import type { Workspace } from "../workspace/workspace";
import type { CommitGuard, CommitRequest, GuardResult } from "./types";

const RULES = "automation/rules.json";
const SNAPSHOTS = "automation/snapshots.csv";
const ORIGINALS = ["portfolio.md", "goals.md"];

interface Guardrails {
  max_order_krw: number;
  max_week_krw: number;
  never_auto_buy: string[];
  halt_if: string[];
}

function parseGuardrails(text: string): Guardrails | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const g = (json as { guardrails?: Record<string, unknown> } | null)?.guardrails;
  if (!g || typeof g.max_order_krw !== "number" || typeof g.max_week_krw !== "number") return null;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
  if (!strings(g.never_auto_buy) || !strings(g.halt_if)) return null;
  return { max_order_krw: g.max_order_krw, max_week_krw: g.max_week_krw, never_auto_buy: g.never_auto_buy, halt_if: g.halt_if };
}

/** 직전 점검(가장 마지막 date+time 묶음)의 value_krw 합계. 비교할 점검이 없으면 null. */
async function lastSnapshotNetWorth(ws: Workspace): Promise<number | null> {
  const text = await ws.readFile(SNAPSHOTS).catch(() => null);
  if (!text) return null;
  const sums = new Map<string, number>();
  for (const line of text.trim().split("\n").slice(1)) {
    const c = line.split(",");
    const v = Number(c[7]);
    if (c.length < 8 || !Number.isFinite(v)) continue;
    const key = `${c[0]} ${c[1]}`;
    sums.set(key, (sums.get(key) ?? 0) + v);
  }
  const keys = [...sums.keys()].sort();
  return keys.length ? sums.get(keys[keys.length - 1])! : null;
}

async function rulesStale(ws: Workspace): Promise<boolean> {
  const rules = await ws.stat(RULES);
  const originals = await Promise.all(ORIGINALS.map((f) => ws.stat(f)));
  // 비교할 원본이 없으면 신선도를 확인할 수 없다 → 오래된 것으로 취급
  if (!rules || originals.some((o) => !o)) return true;
  return rules.mtimeMs < Math.max(...originals.map((o) => o!.mtimeMs));
}

export const financeGuard: CommitGuard = {
  toRequest: financeToRequest,
  refresh: financeRefresh,
  async check(req: CommitRequest, ws: Workspace, weekSpentKrw: number): Promise<GuardResult> {
    const text = await ws.readFile(RULES).catch(() => null);
    const rules = text === null ? null : parseGuardrails(text);
    if (!rules) return { ok: false, reasons: [`${RULES}이 없거나 형식이 올바르지 않아 주문을 막습니다`] };

    const reasons: string[] = [];

    if (!Number.isFinite(req.amountKrw) || req.amountKrw <= 0) reasons.push(`주문 금액이 올바르지 않습니다: ${req.amountKrw}`);
    if (req.amountKrw > rules.max_order_krw) reasons.push(`1회 한도 ${rules.max_order_krw}원 초과`);
    if (weekSpentKrw + req.amountKrw > rules.max_week_krw) reasons.push(`주간 한도 ${rules.max_week_krw}원 초과`);
    if (req.symbol && rules.never_auto_buy.some((s) => s.toUpperCase() === req.symbol!.toUpperCase())) {
      reasons.push(`${req.symbol}은(는) 자동 매수 금지 종목입니다`);
    }

    if (await rulesStale(ws)) reasons.push("rules.json이 portfolio.md/goals.md보다 오래됐습니다. 점검을 먼저 돌려 주세요");

    for (const cond of rules.halt_if) {
      if (cond.includes("토스 조회 실패")) {
        if (!req.toss?.ok) reasons.push("토스 조회에 실패했거나 확인되지 않았습니다");
      } else if (cond.includes("순자산")) {
        const drop = Number(/(\d+(?:\.\d+)?)\s*%/.exec(cond)?.[1]) / 100;
        const now = req.toss?.netWorthKrw;
        const prev = await lastSnapshotNetWorth(ws);
        if (!(drop > 0)) reasons.push(`순자산 중단 조건의 임계값(%)을 해석할 수 없어 주문을 막습니다: ${cond}`);
        else if (now === undefined || prev === null) reasons.push("직전 점검 대비 순자산을 확인할 수 없습니다");
        else if (now <= prev * (1 - drop)) reasons.push(`직전 점검 대비 순자산이 ${drop * 100}% 이상 줄었습니다`);
      } else if (cond.includes("rules.json") && cond.includes("불일치")) {
        // 신선도 검사로 이미 처리됨
      } else {
        reasons.push(`알 수 없는 중단 조건이라 주문을 막습니다: ${cond}`);
      }
    }

    return reasons.length ? { ok: false, reasons } : { ok: true };
  },
};
