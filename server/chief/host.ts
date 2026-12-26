// 비서가 시작한 목표의 채팅은 창이 아니라 여기(서버에 하나)가 갖는다. 창을 닫아도 돌고, 창은 그 채팅에 붙어서 보고 답한다.
import { randomUUID } from "node:crypto";
import type { ClientMsg, Goal, GoalDraftContent, ServerMsg } from "../../shared/protocol";
import type { Connection } from "../connection";

/** 창 하나. 호스트는 실제 경로를 쓰고, 창은 링크를 거친 경로로 열었을 수 있어 서로 바꿔 준다. */
export interface Screen {
  /** 실제 경로 dir을 이 창이 열어 둔 id. 열지 않았으면 undefined. */
  idFor(dir: string): string | undefined;
  /** 이 창의 폴더 id의 실제 경로. */
  dirOf(id: string): string;
  send(m: ServerMsg): void;
}

/** 창에 그대로 전하는 채팅의 소식. 이 밖의 것(승인·팩·설정)은 호스트에서 나가지 않는다. */
const SHOWN = new Set<ServerMsg["type"]>(["chat.event", "chat.user", "chat.options", "permission.request"]);
const key = (workspaceId: string, chatId: string) => `${workspaceId}\0${chatId}`;

/** 창이 아는 폴더 id로 바꿔서 보낸다. 그 폴더를 열지 않은 창에는 보내지 않는다. */
function deliver(screen: Screen, m: ServerMsg, dir: string): void {
  const id = screen.idFor(dir);
  if (id === undefined) return;
  if (m.type === "goal.update") screen.send({ ...m, goal: { ...m.goal, workspaceId: id } });
  else screen.send({ ...m, workspaceId: id } as ServerMsg);
}

export class ChiefHost {
  private chats = new Map<string, { workspaceId: string; chatId: string; options?: ServerMsg }>();
  private screens = new Set<Screen>();
  private conn: Connection;
  /** 호스트의 목표가 바뀌었다(비서 카드의 상태). */
  onGoal: () => void = () => {};

  /** make는 팩·예약 스킬 없이 도는 Connection을 만든다(connection.ts의 headless). */
  constructor(make: (send: (m: ServerMsg) => void) => Connection) {
    this.conn = make((m) => this.broadcast(m));
  }

  private owns(workspaceId: string | undefined, chatId: string | undefined): boolean {
    return this.chats.has(key(workspaceId ?? "", chatId ?? ""));
  }

  private toScreens(m: ServerMsg, workspaceId: string, except?: Screen): void {
    for (const s of this.screens) if (s !== except) deliver(s, m, workspaceId);
  }

  private broadcast(m: ServerMsg): void {
    if (m.type === "goal.update") {
      this.onGoal();
      if (this.owns(m.goal.workspaceId, m.goal.chatId)) this.toScreens(m, m.goal.workspaceId);
      return;
    }
    if (!SHOWN.has(m.type)) return;
    const { workspaceId, chatId } = m as Extract<ServerMsg, { type: "chat.event" }>;
    const chat = this.chats.get(key(workspaceId, chatId));
    if (!chat) return;
    if (m.type === "chat.options") chat.options = m;
    this.toScreens(m, workspaceId);
  }

  async start(dir: string, content: GoalDraftContent): Promise<Goal> {
    const chatId = `chief-${randomUUID().slice(0, 8)}`;
    const { projectId: _, ...goal } = content;
    // 시작하면서 나오는 소식부터 전할 수 있게 먼저 적는다.
    this.chats.set(key(dir, chatId), { workspaceId: dir, chatId });
    try {
      const started = await this.conn.hostStart(dir, chatId, goal);
      this.show(dir);
      return started;
    } catch (e) {
      this.chats.delete(key(dir, chatId));
      throw e;
    }
  }

  attach(screen: Screen): () => void {
    this.screens.add(screen);
    return () => void this.screens.delete(screen);
  }

  /** 그 폴더의 호스트 채팅을 창에 보인다(지난 대화와 기다리는 권한 요청까지). */
  show(dir: string, only?: Screen): void {
    const workspaceId = only ? only.dirOf(dir) : dir;
    for (const c of this.chats.values()) {
      if (c.workspaceId !== workspaceId) continue;
      for (const m of this.replay(c.workspaceId, c.chatId, c.options)) {
        if (only) deliver(only, m, workspaceId);
        else this.toScreens(m, workspaceId);
      }
    }
  }

  private replay(workspaceId: string, chatId: string, options?: ServerMsg): ServerMsg[] {
    const state = this.conn.hostChat(workspaceId, chatId);
    if (!state) return [];
    return [
      { type: "chat.ready", workspaceId, chatId, hosted: true, ...(state.busy ? { busy: true as const } : {}) },
      { type: "chat.transcript", workspaceId, chatId, items: state.items },
      ...(options ? [options] : []),
      ...state.pending.map((p) => ({ type: "permission.request" as const, workspaceId, chatId, ...p })),
    ];
  }

  /**
   * 창이 보낸 메시지가 호스트 채팅의 것이면 여기서 처리하고 true. 적힌 종류만 넘기고, 채팅 id나 목표가
   * 호스트의 것이 아니면 넘기지 않는다(그 창이 평소처럼 처리한다).
   */
  async relay(sent: ClientMsg, screen: Screen, origin?: "phone"): Promise<boolean> {
    const msg = ("workspaceId" in sent && typeof sent.workspaceId === "string" ? { ...sent, workspaceId: screen.dirOf(sent.workspaceId) } : sent) as ClientMsg;
    const forward = () => this.conn.handle(msg, origin);
    switch (msg.type) {
      case "chat.open":
        if (!this.owns(msg.workspaceId, msg.chatId)) return false;
        for (const m of this.replay(msg.workspaceId!, msg.chatId!, this.chats.get(key(msg.workspaceId!, msg.chatId!))?.options)) deliver(screen, m, msg.workspaceId!);
        return true;
      case "chat.send":
        if (!this.owns(msg.workspaceId, msg.chatId)) return false;
        // 보낸 창은 이미 그렸다.
        this.toScreens({ type: "chat.user", workspaceId: msg.workspaceId!, chatId: msg.chatId!, text: msg.text }, msg.workspaceId!, screen);
        // 응답이 끝날 때까지 창의 다음 메시지(중단·권한 답)를 막지 않는다.
        void forward();
        return true;
      case "chat.interrupt":
      case "chat.configure":
      case "goal.start":
        if (!this.owns(msg.workspaceId, msg.chatId)) return false;
        await forward();
        return true;
      case "chat.close":
        if (!this.owns(msg.workspaceId, msg.chatId)) return false;
        await forward();
        this.chats.delete(key(msg.workspaceId!, msg.chatId!));
        return true;
      case "permission.answer":
        if (!this.conn.hasPermission(msg.id)) return false;
        await forward();
        return true;
      case "goal.pause":
      case "goal.stop":
      case "goal.resume":
      case "goal.reply": {
        const goal = await this.conn.findGoal(msg.goalId);
        if (!goal || !this.owns(goal.workspaceId, goal.chatId)) return false;
        await forward();
        return true;
      }
      case "term.open":
        // 호스트가 쓰는 세션을 터미널이 함께 쓰지 않는다.
        if (msg.agent?.chat && this.owns(msg.workspaceId, msg.agent.chat.chatId)) throw new Error("비서가 돌리는 채팅은 터미널로 볼 수 없습니다");
        return false;
      default:
        return false;
    }
  }

  /** 채팅 상태(비서가 "열린 채팅"을 읽을 때). */
  snapshot() {
    return this.conn.hostSnapshot();
  }

  close(): Promise<void> {
    this.screens.clear();
    return this.conn.close();
  }
}
