import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";

interface Entry {
  at: number;
  amountKrw: number;
}
const WEEK_MS = 7 * 86_400_000;

/** 앱에서 제출 완료된 주문 금액 기록. 주간 한도 계산용이며 앱 밖에서 낸 주문은 반영되지 않는다. */
export class SpendLedger {
  private entries: Entry[] = [];
  private broken = false;
  private file: string;

  constructor(private dir: string) {
    this.file = path.join(dir, "spend.json");
    this.load();
  }

  /** 파일을 읽어 검증한다. 없으면 빈 기록, 읽기·형태 오류면 broken(한도 계산 불가). */
  private load(): void {
    this.entries = [];
    this.broken = false;
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, "utf8"));
      const ok = Array.isArray(parsed) && parsed.every((e) => Number.isFinite(e?.at) && Number.isFinite(e?.amountKrw));
      if (!ok) this.broken = true;
      else this.entries = parsed;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") this.broken = true;
    }
  }

  async record(amountKrw: number, at = Date.now()): Promise<void> {
    if (!Number.isFinite(amountKrw)) throw new Error(`기록할 수 없는 금액: ${amountKrw}`);
    this.load(); // 다른 창(인스턴스)의 기록을 덮어쓰지 않도록 쓰기 직전에 다시 읽는다.
    if (this.broken) throw new Error("spend.json을 읽을 수 없어 기록하지 않습니다");
    this.entries.push({ at, amountKrw });
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(this.entries), { mode: 0o600 });
    await rename(tmp, this.file);
  }

  /** 최근 7일 합계. 파일을 읽을 수 없으면 Infinity를 돌려 가드가 거부하게 한다. */
  weekTotal(now = Date.now()): number {
    if (this.broken) return Infinity;
    return this.entries.filter((e) => e.at > now - WEEK_MS).reduce((s, e) => s + e.amountKrw, 0);
  }
}
