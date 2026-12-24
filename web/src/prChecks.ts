export type PrCheck = { name: string; state: "pass" | "fail" | "pending" | "skip"; url?: string };

/** Git 패널 PR 줄 아래 CI 체크 한 줄 요약. 건너뛴 체크는 세지 않는다. 셀 체크가 없으면 null. */
export function checkSummary(checks: PrCheck[]): { label: string; level: "ok" | "bad" | "pending"; pending: boolean } | null {
  const counted = checks.filter((c) => c.state !== "skip");
  if (!counted.length) return null;
  const n = (s: PrCheck["state"]) => counted.filter((c) => c.state === s).length;
  const fail = n("fail");
  const pending = n("pending");
  const parts = [`체크 ${n("pass")}/${counted.length} 통과`, fail ? `실패 ${fail}` : "", pending ? `진행 중 ${pending}` : ""].filter(Boolean);
  return { label: parts.join(" · "), level: fail ? "bad" : pending ? "pending" : "ok", pending: pending > 0 };
}
