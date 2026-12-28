import type { UsageLimits } from "../../shared/protocol";

export const LIMIT_REASON = "사용량 한도";
/** 리셋 시각보다 이만큼 뒤에 재개한다. */
export const RESUME_AFTER_MS = 60_000;
/** 조회값은 최대 1분 전 것이라(usage/claude.ts) 다 찬 창이 없으면 이만큼 뒤에 한 번만 다시 묻는다. */
export const RECHECK_MS = 61_000;
/** 맥이 잠든 동안 타이머는 흐르지 않아, 길게 걸지 않고 벽시계를 다시 본다. */
const TICK_MS = 30_000;

export interface Clock {
  now(): number;
  /** ms 뒤에 한 번 부른다. 돌려주는 함수는 취소다. */
  after(ms: number, fn: () => void): () => void;
}

export const realClock: Clock = {
  now: Date.now,
  after: (ms, fn) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};

/** 다 찬 창들 가운데 가장 늦은 리셋 시각. 다 찬 창이 없거나, 그 창의 시각을 모르거나 지났으면 undefined. */
export function resetAt(u: UsageLimits, now: number): number | undefined {
  const full = [
    [u.fiveHour, u.resets?.fiveHour],
    [u.weekly, u.resets?.weekly],
    [u.scoped?.percent, u.resets?.scoped],
  ].filter(([percent]) => (percent ?? 0) >= 100);
  if (!full.length || full.some(([, at]) => at === undefined || at <= now)) return undefined;
  return Math.max(...full.map(([, at]) => at!));
}

/**
 * 한도가 풀리는 시각을 알아내 그때 fire를 부른다. 시각을 알 수 없으면 아무것도 하지 않는다.
 * lookup이 null이면 조회할 수 없는 것(API 키, Claude가 아닌 에이전트)이라 다시 묻지 않는다.
 */
export function waitForReset(o: { clock: Clock; lookup: () => Promise<UsageLimits | null>; scheduled: (at: number) => Promise<void>; fire: () => Promise<void> }): () => void {
  let cancelled = false;
  let timer: (() => void) | undefined;
  const failed = (e: unknown) => console.error("한도 리셋 뒤 자동 재개 실패:", e);
  const wait = (at: number) => {
    const left = at - o.clock.now();
    if (left <= 0) return void o.fire().catch(failed);
    timer = o.clock.after(Math.min(left, TICK_MS), () => wait(at));
  };
  const ask = async (again: boolean) => {
    const usage = await o.lookup();
    if (cancelled || !usage) return;
    const reset = resetAt(usage, o.clock.now());
    if (reset === undefined) {
      if (again) timer = o.clock.after(RECHECK_MS, () => void ask(false).catch(failed));
      return;
    }
    const at = reset + RESUME_AFTER_MS;
    await o.scheduled(at);
    if (!cancelled) wait(at);
  };
  void ask(true).catch(failed);
  return () => {
    cancelled = true;
    timer?.();
  };
}
