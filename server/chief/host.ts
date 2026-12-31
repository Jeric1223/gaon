// 비서가 시작한 목표의 채팅은 창이 아니라 여기(서버에 하나)가 갖는다. 창을 닫아도 돌고, 창은 그 채팅에 붙어서 보고 답한다.
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ClientMsg, Goal, GoalDraftContent, ServerMsg } from "../../shared/protocol";
import type { Connection } from "../connection";
import { isWorktreeName } from "../git/worktree";
import { readJson, serial, writeJson } from "./jsonFile";

/** 창 하나. 호스트는 실제 경로를 쓰고, 창은 링크를 거친 경로로 열었을 수 있어 서로 바꿔 준다. */
export interface Screen {
  /** 실제 경로 dir을 이 창이 열어 둔 id. 열지 않았으면 undefined. */
  idFor(dir: string): string | undefined;
  /** 이 창의 폴더 id의 실제 경로. */
  dirOf(id: string): string;
  send(m: ServerMsg): void;
}

/** 창에 그대로 전하는 채팅의 소식. 이 밖의 것(승인·팩·설정)은 호스트에서 나가지 않는다. */
const SHOWN = new Set<ServerMsg["type"]>(["chat.event", "chat.user", "chat.options", "permission.request", "permission.done"]);
const key = (workspaceId: string, chatId: string) => `${workspaceId}\0${chatId}`;

/** 창이 아는 폴더 id로 바꿔서 보낸다. 그 폴더를 열지 않은 창에는 보내지 않는다. */
function deliver(screen: Screen, m: ServerMsg, dir: string): void {
  const id = screen.idFor(dir);
  if (id === undefined) return;
  if (m.type === "goal.update") screen.send({ ...m, goal: { ...m.goal, workspaceId: id } });
  else screen.send({ ...m, workspaceId: id } as ServerMsg);
}

/** 파일에 남기는 호스트 채팅. 다시 켜면 재워 둔 채로 읽고, 누가 열 때 세션을 잇는다. */
interface Kept {
  workspaceId: string;
  chatId: string;
  sessionId?: string;
  /** 이 채팅이 도는 가온 worktree의 이름. 없으면 프로젝트 폴더. */
  worktree?: string;
}
type Hosted = Kept & { options?: ServerMsg; at?: { cwd: string; branch: string }; awake?: boolean; waking?: Promise<void> };

export class ChiefHost {
  private chats = new Map<string, Hosted>();
  private writing = serial();
  /** 지난 채팅 목록을 다 읽었다. */
  private ready: Promise<void>;
  private screens = new Set<Screen>();
  private conn: Connection;
  /** 호스트의 목표가 바뀌었다(비서 카드의 상태). */
  onGoal: (goal: Goal) => void = () => {};

  /** make는 팩·예약 스킬 없이 도는 Connection을 만든다(connection.ts의 headless). */
  constructor(make: (send: (m: ServerMsg) => void) => Connection, private file?: string) {
    this.conn = make((m) => this.broadcast(m));
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    if (!this.file) return;
    try {
      const saved = ((await readJson(this.file)) ?? []) as Kept[];
      for (const { workspaceId, chatId, sessionId, worktree } of saved) {
        // 이름이 깨진 것을 프로젝트 폴더의 채팅으로 열지 않는다.
        if (worktree !== undefined && !(typeof worktree === "string" && isWorktreeName(worktree))) continue;
        if (typeof workspaceId !== "string" || typeof chatId !== "string" || !chatId.startsWith("chief-")) continue;
        this.chats.set(key(workspaceId, chatId), { workspaceId, chatId, ...(typeof sessionId === "string" ? { sessionId } : {}), ...(worktree ? { worktree } : {}) });
      }
    } catch (e) {
      console.error("비서가 돌린 채팅 목록을 읽지 못했습니다:", e);
    }
  }

  private save(): Promise<void> {
    const file = this.file;
    if (!file) return Promise.resolve();
    return this.writing(() => writeJson(file, [...this.chats.values()].map(({ workspaceId, chatId, sessionId, worktree }) => ({ workspaceId, chatId, sessionId, worktree })))).catch((e) =>
      console.error("비서가 돌린 채팅 목록을 저장하지 못했습니다:", e),
    );
  }

  /** 재워 둔 채팅의 세션을 잇는다. 동시에 불러도 한 번만 연다. */
  private wake(chat: Hosted): Promise<void> {
    if (chat.awake) return Promise.resolve();
    return (chat.waking ??= this.conn
      .hostOpen(chat.workspaceId, chat.chatId, chat.sessionId, chat.worktree)
      .then(() => {
        chat.awake = true;
        this.show(chat.workspaceId);
      })
      .finally(() => (chat.waking = undefined)));
  }

  /** 그 목표의 채팅을 열어 둔다. 비서가 돌린 채팅이 아니면 throw. */
  async openGoal(goalId: string): Promise<{ dir: string; chatId: string }> {
    await this.ready;
    const goal = await this.conn.findGoal(goalId);
    const chat = goal && this.chats.get(key(goal.workspaceId, goal.chatId));
    if (!chat) throw new Error("비서가 돌린 목표의 채팅이 없습니다");
    await this.wake(chat);
    return { dir: chat.workspaceId, chatId: chat.chatId };
  }

  /** 비서의 일시정지·재개·중단. 비서가 돌린 채팅의 목표만. */
  async control(goalId: string, action: "pause" | "resume" | "stop"): Promise<void> {
    await this.ready;
    const goal = await this.conn.findGoal(goalId);
    const chat = goal && this.chats.get(key(goal.workspaceId, goal.chatId));
    if (!chat) throw new Error("비서가 돌린 목표의 채팅이 없습니다");
    if (action === "resume") await this.wake(chat);
    await this.conn.controlGoal(goalId, action);
  }

  /** 답을 기다리는 목표에 사용자의 말을 전한다. */
  async reply(goalId: string, text: string): Promise<void> {
    await this.openGoal(goalId);
    await this.conn.handle({ type: "goal.reply", goalId, text });
  }

  private owns(workspaceId: string | undefined, chatId: string | undefined): boolean {
    return this.chats.has(key(workspaceId ?? "", chatId ?? ""));
  }

  private toScreens(m: ServerMsg, workspaceId: string, except?: Screen): void {
    for (const s of this.screens) if (s !== except) deliver(s, m, workspaceId);
  }

  private broadcast(m: ServerMsg): void {
    if (m.type === "goal.update") {
      if (this.owns(m.goal.workspaceId, m.goal.chatId)) this.onGoal(m.goal);
      if (this.owns(m.goal.workspaceId, m.goal.chatId)) this.toScreens(m, m.goal.workspaceId);
      return;
    }
    if (m.type === "chat.ready") {
      const opened = this.chats.get(key(m.workspaceId, m.chatId));
      if (opened && m.worktree) opened.at = { cwd: m.worktree.cwd, branch: m.worktree.branch };
      return;
    }
    if (!SHOWN.has(m.type)) return;
    const { workspaceId, chatId } = m as Extract<ServerMsg, { type: "chat.event" }>;
    const chat = this.chats.get(key(workspaceId, chatId));
    if (!chat) return;
    if (m.type === "chat.options") chat.options = m;
    // 다시 켠 뒤에 이 대화를 이어 열 id.
    const sessionId = m.type === "chat.event" ? (m.event as { sessionId?: string } | undefined)?.sessionId : undefined;
    if (sessionId && sessionId !== chat.sessionId) {
      chat.sessionId = sessionId;
      void this.save();
    }
    this.toScreens(m, workspaceId);
  }

  async start(dir: string, content: GoalDraftContent): Promise<Goal> {
    const chatId = `chief-${randomUUID().slice(0, 8)}`;
    const { projectId: _, worktree, ...goal } = content;
    await this.ready;
    // 시작하면서 나오는 소식부터 전할 수 있게 먼저 적는다.
    // worktree 이름은 채팅 id와 같다: 채팅마다 새것이고, 어느 채팅의 것인지 이름으로 안다.
    const chat: Hosted = { workspaceId: dir, chatId, ...(worktree ? { worktree: chatId } : {}) };
    this.chats.set(key(dir, chatId), chat);
    try {
      const started = await this.conn.hostStart(dir, chatId, goal, chat.worktree);
      chat.awake = true;
      await this.save();
      this.show(dir);
      return started;
    } catch (e) {
      this.chats.delete(key(dir, chatId));
      throw e;
    }
  }

  /** 열려 있는 호스트 채팅이 이 폴더(또는 그 아래)에서 돈다. */
  usesDir(dir: string): boolean {
    return [...this.chats.values()].some((c) => c.awake && c.at && (c.at.cwd === dir || c.at.cwd.startsWith(dir + path.sep)));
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
      for (const m of this.replay(c)) {
        if (only) deliver(only, m, workspaceId);
        else this.toScreens(m, workspaceId);
      }
    }
  }

  private replay({ workspaceId, chatId, options, at }: Hosted): ServerMsg[] {
    const state = this.conn.hostChat(workspaceId, chatId);
    if (!state) return [];
    return [
      { type: "chat.ready", workspaceId, chatId, hosted: true, ...(at ? { worktree: at } : {}), ...(state.busy ? { busy: true as const } : {}) },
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
    await this.ready;
    const forward = () => this.conn.handle(msg, origin);
    const owned = (workspaceId?: string, chatId?: string) => this.chats.get(key(workspaceId ?? "", chatId ?? ""));
    switch (msg.type) {
      case "chat.open": {
        const chat = owned(msg.workspaceId, msg.chatId);
        if (!chat) return false;
        // 재워 둔 것은 깨우면서 그 폴더를 연 창 모두에 보인다.
        if (!chat.awake) await this.wake(chat);
        else for (const m of this.replay(chat)) deliver(screen, m, chat.workspaceId);
        return true;
      }
      case "chat.send": {
        const chat = owned(msg.workspaceId, msg.chatId);
        if (!chat) return false;
        await this.wake(chat);
        // 보낸 창은 이미 그렸다.
        this.toScreens({ type: "chat.user", workspaceId: chat.workspaceId, chatId: chat.chatId, text: msg.text }, chat.workspaceId, screen);
        // 응답이 끝날 때까지 창의 다음 메시지(중단·권한 답)를 막지 않는다.
        void forward().catch((e) => console.error("비서 채팅에 보내지 못했습니다:", e));
        return true;
      }
      case "chat.interrupt":
      case "chat.configure":
      case "goal.start": {
        const chat = owned(msg.workspaceId, msg.chatId);
        if (!chat) return false;
        await this.wake(chat);
        await forward();
        return true;
      }
      case "chat.tool": {
        // 단계 대화는 그 창이 세션 기록에서 읽는다(relay.read와 같다).
        if (origin === "phone" || msg.goalId !== undefined || typeof msg.id !== "string") return false;
        const chat = owned(msg.workspaceId, msg.chatId);
        if (!chat) return false;
        deliver(screen, this.conn.toolAnswer(chat.workspaceId, chat.chatId, msg.id), chat.workspaceId);
        return true;
      }
      case "runlog.read":
      case "runlog.result": {
        if (origin === "phone") return false;
        const chat = owned(msg.workspaceId, msg.chatId);
        if (!chat) return false;
        await this.wake(chat);
        deliver(screen, await this.conn.runlogAnswer(chat.workspaceId, { ...msg, workspaceId: chat.workspaceId }), chat.workspaceId);
        return true;
      }
      case "chat.close": {
        const chat = owned(msg.workspaceId, msg.chatId);
        if (!chat) return false;
        // 기록은 남겨 비서 대화에서 다시 열 수 있게 한다.
        if (chat.awake) await forward();
        chat.awake = false;
        return true;
      }
      case "permission.answer":
        if (!this.conn.hasPermission(msg.id)) return false;
        await forward();
        return true;
      case "goal.pause":
      case "goal.stop":
      case "goal.resume":
      case "goal.reply":
      case "goal.add": {
        const goal = await this.conn.findGoal(msg.goalId);
        const chat = goal && owned(goal.workspaceId, goal.chatId);
        if (!chat) return false;
        if (msg.type === "goal.resume" || msg.type === "goal.reply") await this.wake(chat);
        await forward();
        return true;
      }
      case "term.open":
        // 호스트가 쓰는 세션을 터미널이 함께 쓰지 않는다.
        if (msg.agent?.chat && owned(msg.workspaceId, msg.agent.chat.chatId)) throw new Error("비서가 돌리는 채팅은 터미널로 볼 수 없습니다");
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
    // 끄면서 생기는 일시정지는 알리지 않는다. 다시 켠 뒤에 비서가 알린다.
    this.onGoal = () => {};
    return this.conn.close();
  }
}
