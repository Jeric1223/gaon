import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 세션 id별 마지막 누적 비용. claude의 total_cost_usd는 이어 연 세션에서 지난 비용까지 담으므로
 * 이 값이 있어야 첫 턴의 몫만 셀 수 있다. 없으면 누적값 전체를 센다(적게 세지 않는다).
 */
export class SessionCosts {
  private totals = new Map<string, number>();
  constructor(private file?: string) {
    if (!file) return;
    try {
      for (const [id, v] of Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>)) {
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) this.totals.set(id, v);
      }
    } catch {
      // 없거나 깨졌으면 기준을 모르는 것으로 본다(많이 세는 쪽).
    }
  }

  get(sessionId: string): number | undefined {
    return this.totals.get(sessionId);
  }

  set(sessionId: string, total: number): void {
    this.totals.set(sessionId, total);
    if (!this.file) return;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      writeFileSync(`${this.file}.tmp`, JSON.stringify(Object.fromEntries(this.totals)), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
    } catch (e) {
      console.error("세션 비용 기준을 저장하지 못했습니다:", e);
    }
  }
}
