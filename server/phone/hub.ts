import { randomUUID } from "node:crypto";
import type { ClientMsg, PhoneWorkspace, ServerMsg } from "../../shared/protocol";

/** 폰에 알리는 서버 메시지. 파일 내용·팩 데이터는 폰으로 보내지 않는다(터미널 출력은 허용한 기기에만). */
const PHONE_EVENTS = new Set<ServerMsg["type"]>([
  "workspace.ready",
  "workspace.closed",
  "chat.ready",
  "chat.event",
  "chat.user",
  "chat.transcript",
  "permission.request",
  "permission.done",
  "chat.title",
  "chat.closed",
  "usage",
  "goal.update",
]);
/** 폰이 보낼 수 있는 명령. 채팅(보내기·중단·권한/질문 답·열기·닫기)과 요금제 사용량 조회만 — 터미널(셸), 파일, 팩, 승인, 목표 시작은 맥에서만 한다. */
const PHONE_COMMANDS = new Set<ClientMsg["type"]>(["chat.send", "chat.interrupt", "permission.answer", "chat.open", "chat.close", "goal.pause", "goal.resume", "goal.stop", "goal.reply", "usage.get"]);

/** 터미널을 허용한 폰만 보내는 명령. 셸을 여는 것과 같으므로 기기별로 따로 허용한다. */
const TERMINAL_COMMANDS = new Set<ClientMsg["type"]>(["term.open", "term.input", "term.resize", "term.close"]);
const TERMINAL_EVENTS = new Set<ServerMsg["type"]>(["term.data", "term.exit"]);

export interface HubMember {
  snapshot(): PhoneWorkspace[];
  handle(msg: ClientMsg, origin?: "phone"): Promise<void>;
}
export interface HubEvent {
  connId: string;
  msg: ServerMsg;
}

/**
 * 살아 있는 Connection들의 등록부. 세션은 Connection 안에 그대로 두고, 폰은 여기서 상태를 보고(snapshot)
 * 이벤트를 받고(subscribe) 명령을 되돌려 보낸다(route).
 */
export class Hub {
  private members = new Map<string, HubMember>();
  private listeners = new Map<(e: HubEvent) => void, { terminal: boolean }>();

  register(member: HubMember): { id: string; unregister(): void } {
    const id = randomUUID();
    this.members.set(id, member);
    return { id, unregister: () => void this.members.delete(id) };
  }

  subscribe(fn: (e: HubEvent) => void, opts: { terminal?: boolean } = {}): () => void {
    this.listeners.set(fn, { terminal: !!opts.terminal });
    return () => void this.listeners.delete(fn);
  }

  emit(connId: string, msg: ServerMsg): void {
    const term = TERMINAL_EVENTS.has(msg.type);
    if (!term && !PHONE_EVENTS.has(msg.type)) return;
    for (const [fn, o] of this.listeners) if (!term || o.terminal) fn({ connId, msg });
  }

  snapshot(): { connId: string; workspaces: PhoneWorkspace[] }[] {
    return [...this.members].map(([connId, m]) => ({ connId, workspaces: m.snapshot() }));
  }

  async route(connId: string, msg: ClientMsg, opts: { terminal?: boolean } = {}): Promise<void> {
    if (!PHONE_COMMANDS.has(msg.type) && !(opts.terminal && TERMINAL_COMMANDS.has(msg.type))) throw new Error(`폰에서 쓸 수 없는 명령: ${msg.type}`);
    const m = this.members.get(connId);
    if (!m) throw new Error("연결을 찾을 수 없습니다");
    await m.handle(msg, "phone");
  }
}
