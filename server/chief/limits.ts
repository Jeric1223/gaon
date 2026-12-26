import path from "node:path";
import type { Goal, GoalLimitSettings } from "../../shared/protocol";
import { SessionCosts } from "../harness/costs";
import { readJson, serial, writeJson } from "./jsonFile";

export const DEFAULT_LIMITS: GoalLimitSettings = { maxConcurrent: 3, dailyUsd: 20 };
const WHERE = "설정 → 비서에서 바꿀 수 있습니다";
const ACTIVE = new Set<Goal["status"]>(["running", "deciding", "waiting-user"]);
const usd = (n: number) => `$${Math.round(n * 100) / 100}`;

/** 상한 때문에 시작·재개하지 못했다. */
export class LimitError extends Error {}

/** 이 컴퓨터의 현지 날짜. */
export const localDay = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function valid(v: unknown): GoalLimitSettings | undefined {
  const { maxConcurrent, dailyUsd } = (v ?? {}) as Partial<GoalLimitSettings>;
  if (!Number.isInteger(maxConcurrent) || maxConcurrent! < 1 || maxConcurrent! > 20) return undefined;
  if (typeof dailyUsd !== "number" || !Number.isFinite(dailyUsd) || dailyUsd <= 0 || dailyUsd > 10_000) return undefined;
  return { maxConcurrent: maxConcurrent!, dailyUsd };
}

/**
 * 동시에 도는 목표 수와 하루 비용의 상한. 모든 연결이 하나를 같이 쓴다.
 * 예약 금액은 저장하지 않고 도는 목표에서 그때그때 계산한다: 끝남·중단·실패·재시작 어디서도 새지 않는다.
 */
export class GoalLimits {
  readonly sessions: SessionCosts;
  /** 시작·재개의 확인과 저장을 하나씩 한다(동시에 두 번 눌러 상한을 넘지 않게). */
  readonly lock = serial();
  private writing = serial();
  private cache?: GoalLimitSettings;
  /** 날짜 → 그날 쓴 금액. */
  private ledger?: Record<string, number>;
  private broken?: string;

  /** dir이 없으면 메모리에만 둔다(테스트용). */
  constructor(private dir?: string, private now: () => number = Date.now) {
    this.sessions = new SessionCosts(dir && path.join(dir, "session-costs.json"));
  }

  private file(name: string): string | undefined {
    return this.dir && path.join(this.dir, name);
  }

  async settings(): Promise<GoalLimitSettings> {
    if (this.cache) return this.cache;
    const file = this.file("limits.json");
    const saved = file
      ? await readJson(file).catch((e) => {
          console.error("상한 설정을 읽지 못해 기본값을 씁니다:", e);
          return undefined;
        })
      : undefined;
    return (this.cache ??= valid(saved) ?? { ...DEFAULT_LIMITS });
  }

  async setSettings(next: unknown): Promise<void> {
    const v = valid(next);
    if (!v) throw new Error("동시 목표 수는 1~20, 하루 비용 상한은 0보다 크고 $10000 이하여야 합니다");
    const file = this.file("limits.json");
    if (file) await writeJson(file, v);
    this.cache = v;
  }

  private async load(): Promise<Record<string, number>> {
    if (this.broken) throw new LimitError(this.broken);
    if (this.ledger) return this.ledger;
    const file = this.file("ledger.json");
    try {
      const saved = (file ? await readJson(file) : undefined) ?? {};
      if (typeof saved !== "object" || Array.isArray(saved) || Object.values(saved as object).some((v) => typeof v !== "number" || !Number.isFinite(v) || v < 0)) throw new Error("형식이 다릅니다");
      return (this.ledger ??= saved as Record<string, number>);
    } catch (e) {
      console.error("비용 기록을 읽지 못했습니다:", e);
      // 얼마를 썼는지 모르면 시작하지 않는다.
      throw new LimitError(`비용 기록을 읽지 못해 목표를 시작하지 않습니다. 파일을 확인한 뒤 앱을 다시 켜 주세요: ${file}`);
    }
  }

  async spentToday(): Promise<number> {
    return (await this.load())[localDay(this.now())] ?? 0;
  }

  /** 쓴 금액을 지금 날짜에 더한다. 실패해도 던지지 않고, 이후의 시작을 막는다. */
  spend(amount: number): Promise<void> {
    if (!(amount > 0) || !Number.isFinite(amount)) return Promise.resolve();
    return this.writing(async () => {
      try {
        const ledger = await this.load();
        const day = localDay(this.now());
        ledger[day] = (ledger[day] ?? 0) + amount;
        const file = this.file("ledger.json");
        if (file) await writeJson(file, ledger);
      } catch (e) {
        console.error("비용을 기록하지 못했습니다:", e);
        this.broken ??= "비용을 기록하지 못해 목표를 시작하지 않습니다. 디스크를 확인한 뒤 앱을 다시 켜 주세요";
      }
    });
  }

  /** 목표를 새로 돌릴 수 없는 이유. goals는 저장된 모든 목표. */
  async refusal(goals: Goal[], next: Goal): Promise<string | undefined> {
    const { maxConcurrent, dailyUsd } = await this.settings();
    const active = goals.filter((g) => g.id !== next.id && ACTIVE.has(g.status));
    if (active.length >= maxConcurrent) return `동시에 도는 목표가 상한(${maxConcurrent}개)에 닿았습니다. ${WHERE}`;
    let spent: number;
    try {
      spent = await this.spentToday();
    } catch (e) {
      if (e instanceof LimitError) return e.message;
      throw e;
    }
    if (spent >= dailyUsd) return `오늘 비용이 하루 상한(${usd(dailyUsd)})에 닿았습니다. ${WHERE}`;
    // 비용 상한이 없는 목표는 하루 상한을 동시 수로 나눈 몫을 잡아 둔다.
    const reserved = (g: Goal) => (g.maxUsd === undefined ? dailyUsd / maxConcurrent : Math.max(0, g.maxUsd - g.costUsd));
    const left = dailyUsd - spent - active.reduce((n, g) => n + reserved(g), 0);
    if (left <= 0) return `도는 목표들이 하루 상한(${usd(dailyUsd)})의 남은 금액을 모두 잡고 있습니다. ${WHERE}`;
    if (next.maxUsd !== undefined && reserved(next) > left) return `하루 상한에서 남은 금액(${usd(left)})보다 이 목표의 비용 상한(${usd(reserved(next))})이 큽니다. 비용 상한을 낮추거나 ${WHERE}`;
    return undefined;
  }

  /** 도는 목표를 턴 경계에서 멈춰야 하는 이유. */
  async stopReason(goals: Goal[], goal: Goal): Promise<string | undefined> {
    const { maxConcurrent, dailyUsd } = await this.settings();
    try {
      if ((await this.spentToday()) >= dailyUsd) return `하루 비용 상한(${usd(dailyUsd)})에 닿았습니다. ${WHERE}`;
    } catch (e) {
      if (e instanceof LimitError) return e.message;
      throw e;
    }
    // 상한을 낮췄으면 늦게 만든 것부터 넘친 만큼 멈춘다.
    const active = goals.filter((g) => ACTIVE.has(g.status)).sort((a, b) => a.createdAt - b.createdAt);
    return active.findIndex((g) => g.id === goal.id) >= maxConcurrent ? `동시에 도는 목표 상한(${maxConcurrent}개)을 넘었습니다. ${WHERE}` : undefined;
  }
}
