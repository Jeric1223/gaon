import type { UsageLimits } from "../../shared/protocol";

const pct = (n: number) => `${Math.round(n)}%`;

function until(at: number, now: number): string {
  const min = Math.max(0, Math.round((at - now) / 60_000));
  if (min >= 1440) return `${Math.floor(min / 1440)}일`;
  if (min >= 60) return min % 60 ? `${Math.floor(min / 60)}시간 ${min % 60}분` : `${min / 60}시간`;
  return `${min}분`;
}

/** 컴포저 바의 사용량 칩 표시. 사용률이 하나도 없으면 null. */
export function usageView(u: UsageLimits, now = Date.now()): { label: string; title: string; level: "" | "warn" | "bad" } | null {
  const rows: [short: string | null, long: string, percent: number, resetAt?: number][] = [];
  if (u.fiveHour !== undefined) rows.push(["5h", "5시간 창", u.fiveHour, u.resets?.fiveHour]);
  if (u.weekly !== undefined) rows.push(["주간", "주간", u.weekly, u.resets?.weekly]);
  if (u.scoped) rows.push([null, `주간(${u.scoped.label})`, u.scoped.percent, u.resets?.scoped]);
  if (!rows.length) return null;
  const label = rows.filter(([s]) => s).map(([s, , p]) => `${s} ${pct(p)}`).join(" · ");
  const title = rows.map(([, l, p, at]) => `${l} ${pct(p)}${at ? ` · ${until(at, now)} 뒤 리셋` : ""}`).join("\n");
  const max = Math.max(...rows.map(([, , p]) => p));
  return { label, title, level: max >= 95 ? "bad" : max >= 80 ? "warn" : "" };
}
