import type { BusyChat } from "../board";
import { randomUUID } from "node:crypto";
import type { ClientMsg, Goal, PhoneAgent, PhoneWorkspace, ServerMsg } from "../../shared/protocol";
import { phoneCommand, type PhoneAllow } from "./command";
import { SentLog } from "./sent";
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
  /** 작업 보드의 진행 중 열. */
  busyChats?(): BusyChat[];
  handle(msg: ClientMsg, origin?: "phone"): Promise<void>;
  /** 이 연결의 실행기가 그 목표를 돌리고 있다. */
  drivesGoal?(goalId: string): boolean;
  controlGoal?(goalId: string, action: "pause" | "stop"): Promise<void>;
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
  /** 지금 넘기는 중이라 아직 채팅에 들어갔는지 모르는 전송 번호. */
  private sending = new Set<string>();
  /** 다듬기를 부탁한 폰(요청 id → 그 소켓의 allow). 답은 그 폰에만 보낸다. */
  private refiners = new Map<string, PhoneAllow>();

  constructor(private log = new SentLog()) {}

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
    if (msg.type === "chat.user" && msg.sendId) this.log.add(msg.sendId);
    if (msg.type === "goal.refine") {
      const asker = this.refiners.get(msg.id);
      this.refiners.delete(msg.id);
      for (const [fn, o] of this.listeners) if (o === asker && o.control) fn({ connId, msg });
      return;
    }
    const term = TERMINAL_EVENTS.has(msg.type);
    const changes = CHANGES_EVENTS.has(msg.type);
    if (!term && !changes && !PHONE_EVENTS.has(msg.type)) return;
    const out = forPhone(msg);
    for (const [fn, o] of this.listeners) if ((!term || o.terminal) && (!changes || o.changes)) fn({ connId, msg: out });
  }

  /** except가 아닌 연결 중 그 목표를 돌리고 있는 것. */
  goalDriver(goalId: string, except?: string): HubMember | undefined {
    return [...this.members].find(([id, m]) => id !== except && m.drivesGoal?.(goalId))?.[1];
  }

  busyChats(): BusyChat[] {
    return [...this.members.values()].flatMap((m) => m.busyChats?.() ?? []);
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
    if (checked.type === "goal.refine") this.refiners.set(checked.id, opts);
    const id = checked.type === "chat.send" ? checked.sendId : undefined;
    if (!id) return m.handle(checked, "phone");
    // 같은 메시지를 다시 보냈다. 넘기는 중이면 chat.user가 곧 알리고, 이미 들어갔으면 부른 쪽이 sent로 확인해 알린다.
    if (this.sending.has(id) || this.log.has(id)) return;
    this.sending.add(id);
    try {
      await m.handle(checked, "phone");
    } finally {
      this.sending.delete(id);
    }
    if (!this.log.has(id)) throw new Error("맥이 메시지를 받지 않았습니다. 잠시 뒤에 다시 보내 주세요");
  }

  /** 준 전송 번호 가운데 채팅에 들어간 것. */
  sent(ids: string[]): string[] {
    return ids.filter((id) => this.log.has(id));
  }
}
