import { randomUUID } from "node:crypto";
import type { ClientMsg, Goal, PhoneAgent, PhoneWorkspace, ServerMsg } from "../../shared/protocol";
import { phoneCommand, type PhoneAllow } from "./command";
import { forPhone, phoneGoal, snapshotForPhone } from "./view";

/** 폰에 알리는 서버 메시지. 맥 화면이 연 파일과 팩 데이터는 폰으로 보내지 않는다(터미널 출력은 허용한 기기에만). */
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
  "goal.list",
  "chat.options",
  "chat.settings",
  "chat.tool",
  "commands",
]);
const TERMINAL_EVENTS = new Set<ServerMsg["type"]>(["term.data", "term.exit"]);
const CHANGES_EVENTS = new Set<ServerMsg["type"]>(["changes", "changes.diff"]);

export interface HubMember {
  snapshot(): PhoneWorkspace[];
  /** 새 채팅에서 고를 에이전트와, 이 연결이 아는 목표. */
  extras?(): { agents: PhoneAgent[]; goals: Goal[] };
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
  private listeners = new Map<(e: HubEvent) => void, PhoneAllow>();

  register(member: HubMember): { id: string; unregister(): void } {
    const id = randomUUID();
    this.members.set(id, member);
    return { id, unregister: () => void this.members.delete(id) };
  }

  /** allow는 보낼 때마다 다시 본다. 맥에서 허용을 끄면 열려 있는 소켓에도 바로 먹는다. */
  subscribe(fn: (e: HubEvent) => void, allow: PhoneAllow = {}): () => void {
    this.listeners.set(fn, allow);
    return () => void this.listeners.delete(fn);
  }

  emit(connId: string, msg: ServerMsg): void {
    const term = TERMINAL_EVENTS.has(msg.type);
    const changes = CHANGES_EVENTS.has(msg.type);
    if (!term && !changes && !PHONE_EVENTS.has(msg.type)) return;
    const out = forPhone(msg);
    for (const [fn, o] of this.listeners) if ((!term || o.terminal) && (!changes || o.changes)) fn({ connId, msg: out });
  }

  snapshot(): { connId: string; workspaces: PhoneWorkspace[]; agents?: PhoneAgent[]; goals?: Goal[] }[] {
    return [...this.members].map(([connId, m]) => {
      const x = m.extras?.();
      return { connId, workspaces: snapshotForPhone(m.snapshot()), ...(x ? { agents: x.agents, goals: x.goals.map(phoneGoal) } : {}) };
    });
  }

  /** 폰의 명령을 확인한 뒤(command.ts) 그 연결로 보낸다. */
  async route(connId: string, msg: ClientMsg, opts: PhoneAllow = {}): Promise<void> {
    const checked = phoneCommand(msg, opts);
    const m = this.members.get(connId);
    if (!m) throw new Error("연결을 찾을 수 없습니다");
    await m.handle(checked, "phone");
  }
}
