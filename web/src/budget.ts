/** 화면에 보일 금액. 올림하면 낮춰도 다시 막히므로 센트 아래는 버린다. */
export const cents = (n: number) => Math.floor(n * 100 + 1e-6) / 100;

export interface BudgetBlock {
  reason: string;
  /** 남은 금액에 맞춘 전체 비용 상한. 낮춰도 시작할 수 없으면 없다. */
  lowered?: number;
}

/**
 * 오늘 남은 금액(left)으로 이 비용 상한(cap)을 쓸 수 없는 이유. used는 상한에서 이미 쓴 금액(분업 나누기).
 * 판단은 서버(limits.ts)와 같고, 최종 확인은 서버가 한다.
 */
export function budgetBlock(left: number | undefined, cap?: number, used = 0): BudgetBlock | undefined {
  if (left === undefined) return undefined;
  if (left <= 0) return { reason: "오늘 남은 금액이 없습니다. 하루 상한을 올려 주세요" };
  if (cap === undefined) return undefined;
  const lowered = cents(used + left);
  const fix = lowered > used ? { lowered } : {};
  if (cap - used <= 0) return { reason: `나누는 데 $${used.toFixed(2)}를 써서 비용 상한이 남지 않았습니다. 비용 상한을 올려 주세요` };
  if (cap - used > left + 1e-9) return { reason: `오늘 남은 금액($${cents(left).toFixed(2)})보다 비용 상한이 큽니다`, ...fix };
  return undefined;
}
