import { randomUUID } from "node:crypto";
import type { CommitGuard, CommitRequest } from "../guards";
import type { Workspace } from "../workspace/workspace";

export interface Approval {
  id: string;
  request: CommitRequest;
  preview: unknown;
  status: "pending" | "submitting" | "done" | "rejected" | "failed";
  reasons?: string[];
}

interface Deps {
  guard: CommitGuard;
  ws: Workspace;
  execute: (req: CommitRequest) => Promise<unknown>;
  weekSpentKrw: () => Promise<number>;
  /** 제출 직전 외부 상태를 다시 조회해 요청을 갱신한다. throw하면 제출하지 않고 failed. */
  refresh?: (req: CommitRequest) => Promise<CommitRequest>;
  /** 가드 통과 후 제출 직전에 지출을 기록한다. throw하면 제출하지 않고 failed(fail closed). */
  reserve?: (req: CommitRequest) => Promise<void>;
  /** 항목이 생기거나 상태가 바뀔 때마다 호출 */
  onChange?: (a: Approval) => void;
}

/** 요청 자체만 저장한다(60초 만료 토큰은 저장하지 않음 — 제출 시 서버가 다시 prepare). */
export class ApprovalQueue {
  private items = new Map<string, Approval>();
  private nonces = new Map<string, string>();
  // 승인 한 건의 refresh→check→reserve→execute가 끝나야 다음 건이 시작한다(주간 한도 합산 경쟁 방지).
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private deps: Deps) {}

  add(request: CommitRequest, preview: unknown): Approval {
    const a: Approval = { id: randomUUID(), request, preview, status: "pending" };
    this.items.set(a.id, a);
    this.deps.onChange?.(a);
    return a;
  }

  list(): Approval[] {
    return [...this.items.values()];
  }

  /** 다이얼로그를 열 때마다 새 nonce 발급. 이전 nonce는 무효가 된다. */
  openDialog(id: string): { nonce: string; approval: Approval } {
    const approval = this.get(id);
    if (approval.status !== "pending") throw new Error(`승인 대기 상태가 아닙니다: ${approval.status}`);
    const nonce = randomUUID();
    this.nonces.set(id, nonce);
    return { nonce, approval };
  }

  async approve(id: string, nonce: string): Promise<Approval> {
    const a = this.get(id);
    // pending→submitting 전이를 await 이전에 동기적으로 선점해 중복 제출을 막는다.
    if (a.status !== "pending") throw new Error(`승인할 수 없는 상태: ${a.status}`);
    const expected = this.nonces.get(id);
    if (!expected || expected !== nonce) throw new Error("승인 확인 값(nonce)이 올바르지 않습니다");
    this.nonces.delete(id);
    a.status = "submitting";
    this.deps.onChange?.(a);

    const run = this.chain.then(() => this.submit(a));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async submit(a: Approval): Promise<Approval> {
    try {
      if (this.deps.refresh) a.request = await this.deps.refresh(a.request);
      const guard = await this.deps.guard.check(a.request, this.deps.ws, await this.deps.weekSpentKrw());
      if (!guard.ok) {
        a.status = "failed";
        a.reasons = guard.reasons;
        this.deps.onChange?.(a);
        return a;
      }
      await this.deps.reserve?.(a.request);
      await this.deps.execute(a.request);
      a.status = "done";
    } catch (e) {
      a.status = "failed";
      a.reasons = [e instanceof Error ? e.message : String(e)];
    }
    this.deps.onChange?.(a);
    return a;
  }

  reject(id: string): Approval {
    const a = this.get(id);
    if (a.status !== "pending") throw new Error(`거절할 수 없는 상태: ${a.status}`);
    this.nonces.delete(id);
    a.status = "rejected";
    this.deps.onChange?.(a);
    return a;
  }

  private get(id: string): Approval {
    const a = this.items.get(id);
    if (!a) throw new Error(`없는 승인: ${id}`);
    return a;
  }
}
