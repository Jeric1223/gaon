import { financeGuard } from "./finance";
import type { CommitGuard } from "./types";

export type { CommitGuard, CommitRequest, GuardResult, Read } from "./types";

const denyAll: CommitGuard = {
  async check() {
    return { ok: false, reasons: ["가드가 지정되지 않은 팩의 주문은 허용되지 않습니다"] };
  },
};

const guards: Record<string, CommitGuard> = { finance: financeGuard };

/** 이름이 없거나 모르는 가드는 모든 commit을 거부한다. */
export function getGuard(name: string | undefined): CommitGuard {
  return (name && guards[name]) || denyAll;
}
