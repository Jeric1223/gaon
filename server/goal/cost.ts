/** 모델을 부르기 전에 끝나는 실패. 쓴 돈이 없다. */
const NOTHING_RAN = new Set(["needs-login", "not-installed", "refused"]);

/** 턴은 돌았는데 금액을 모른다(Codex, 결과 없이 죽은 세션). 0이 아니라 "알 수 없음"으로 센다. */
export const ranWithoutCost = (costUsd: number | undefined, error?: string) => costUsd === undefined && !NOTHING_RAN.has(error ?? "");
