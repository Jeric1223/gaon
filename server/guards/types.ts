import type { Workspace } from "../workspace/workspace";

export interface CommitRequest {
  tool: string;
  args: Record<string, unknown>;
  symbol?: string;
  amountKrw: number;
  /** 서버가 제출 직전에 조회한 토스 상태. 없으면 halt_if 판단 불가 → 거부(fail closed). */
  toss?: { ok: boolean; netWorthKrw?: number };
}

/** 팩 업스트림의 read 등급 도구를 서버가 직접 호출한다(결과는 JSON으로 파싱). 실패하면 throw. */
export type Read = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

export type GuardResult = { ok: true } | { ok: false; reasons: string[] };

export interface CommitGuard {
  check(req: CommitRequest, ws: Workspace, weekSpentKrw: number): Promise<GuardResult>;
  /** prepare 결과를 승인 요청으로 바꾼다(금액 환산). 없으면 게이트웨이 기본값(NaN → 거부). */
  toRequest?(tool: string, args: Record<string, unknown>, preview: unknown, read: Read): Promise<CommitRequest>;
  /** 제출 직전에 외부 상태를 다시 조회해 요청을 갱신한다. 실패하면 toss.ok=false로 채워 가드가 거부한다. */
  refresh?(req: CommitRequest, read: Read): Promise<CommitRequest>;
}
