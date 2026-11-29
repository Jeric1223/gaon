import { randomBytes } from "node:crypto";

const TTL_MS = 15 * 60_000;

/** 폰 연결용 일회용 티켓. 메모리에만 두며, 쓰면 바로 지운다. */
export class Pairing {
  private tickets = new Map<string, { exp: number; terminal: boolean }>();

  constructor(private now: () => number = Date.now) {}

  /** terminal: 이 티켓으로 붙는 폰에 셸(터미널) 사용을 허용한다. 기본은 허용 안 함. */
  issue(opts: { terminal?: boolean } = {}): { ticket: string; expiresAt: number } {
    const ticket = randomBytes(24).toString("base64url");
    const expiresAt = this.now() + TTL_MS;
    this.tickets.set(ticket, { exp: expiresAt, terminal: !!opts.terminal });
    return { ticket, expiresAt };
  }

  /** 유효한 티켓이면 소모하고 허용 범위를, 아니면 null. */
  redeem(ticket: string): { terminal: boolean } | null {
    const t = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    return t && t.exp >= this.now() ? { terminal: t.terminal } : null;
  }

  /** 아직 만료 전인 티켓이 있는지. */
  pending(): boolean {
    for (const [t, { exp }] of this.tickets) {
      if (exp >= this.now()) return true;
      this.tickets.delete(t);
    }
    return false;
  }
}
