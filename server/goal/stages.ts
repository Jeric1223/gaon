// 이어달리기의 단계 세션. 채팅 id를 주지 않고 목표 id로 들고 있어, 탭·사이드바·폰 목록에 나타나지 않는다.
// 목표를 찾는 일(active·permission·chatClosed·halt)은 늘 원래 채팅 id(goal.chatId)로 한다.
import type { Goal, ServerMsg, TranscriptItem } from "../../shared/protocol";
import type { ChatSession, OpenSessionOptions } from "../harness/manager";
import { ranWithoutCost } from "./cost";
import { currentRun } from "./relay";
import type { TurnResult } from "./runner";

const MAX_ITEMS = 500;

/** 원래 채팅에서 물려받는 것. */
export interface StageOrigin {
  options: Omit<OpenSessionOptions, "resume" | "fork">;
  /** 새 세션의 첫 글 앞에 붙일 가온 안내문. */
  intro: string;
}

export interface StageDeps {
  open(o: OpenSessionOptions): ChatSession;
  has?(cwd: string, id: string): Promise<boolean>;
  read?(cwd: string, id: string): Promise<{ items: TranscriptItem[] } | null>;
  send(m: ServerMsg): void;
}

interface Stage {
  workspaceId: string;
  chatId: string;
  run: number;
  session: ChatSession;
  cwd: string;
  items: TranscriptItem[];
  /** 이 세션이 이미 지시를 받았다(기록에서 이어 연 것 포함). */
  sent: boolean;
  intro: string;
  /** 도는 턴. 끝나면 풀린다. */
  turn?: Promise<void>;
}

const replyOf = (items: TranscriptItem[]) => items.slice(items.map((i) => i.type).lastIndexOf("user") + 1).map((i) => (i.type === "text" ? i.text : "")).join("");

export class Stages {
  private live = new Map<string, Stage>();
  constructor(private deps: StageDeps) {}

  async open(goal: Goal, origin: StageOrigin): Promise<{ fresh: boolean; lastReply?: string }> {
    const relay = goal.relay!;
    const run = relay.runs.length - 1;
    const now = this.live.get(goal.id);
    if (now?.run === run) return { fresh: !now.sent };
    await this.close(goal.id);
    const { sessionId } = currentRun(relay);
    const cwd = origin.options.cwd;
    const resume = sessionId && (await this.deps.has?.(cwd, sessionId)) ? sessionId : undefined;
    const session = this.deps.open({ ...origin.options, ...(resume ? { resume } : {}) });
    const { model, effort } = relay.stages[relay.current]!;
    session.configure?.({ model, ...(effort ? { effort } : {}), permissionMode: relay.permissionMode });
    const items = resume ? ((await this.deps.read?.(cwd, resume))?.items ?? []) : [];
    // 기록을 읽는 사이에 다른 흐름(일시정지 직후 재개)이 먼저 열었으면 그것을 쓴다.
    const other = this.live.get(goal.id);
    if (other?.run === run) {
      await session.close();
      return { fresh: !other.sent };
    }
    this.live.set(goal.id, { workspaceId: goal.workspaceId, chatId: goal.chatId, run, session, cwd, items, sent: !!resume, intro: resume ? "" : origin.intro });
    return resume ? { fresh: false, lastReply: replyOf(items) } : { fresh: true };
  }

  async send(goal: Goal, text: string): Promise<TurnResult> {
    const stage = this.live.get(goal.id);
    if (!stage) throw new Error("단계 채팅이 열려 있지 않습니다");
    if (stage.turn) throw new Error("이전 응답이 끝나지 않았습니다");
    const push = (item: TranscriptItem) => {
      stage.items = [...stage.items, item].slice(-MAX_ITEMS);
      this.deps.send({ type: "relay.item", workspaceId: stage.workspaceId, chatId: stage.chatId, goalId: goal.id, run: stage.run, item });
    };
    let finish = () => {};
    stage.turn = new Promise<void>((r) => (finish = r));
    try {
      const first = stage.sent ? text : stage.intro + text;
      stage.sent = true;
      push({ type: "user", text });
      const result: TurnResult = { reply: "" };
      for await (const event of stage.session.send(first)) {
        if (event.type === "text") result.reply += event.text;
        if (event.type === "done" || event.type === "error") {
          result.costUsd = event.costUsd;
          result.sessionId = event.sessionId;
        }
        if (event.type === "error") result.error = event.kind;
        push(event);
      }
      if (ranWithoutCost(result.costUsd, result.error)) result.costUnknown = true;
      return result;
    } finally {
      stage.turn = undefined;
      finish();
    }
  }

  /** 열려 있는 회차의 세션 id. 첫 턴이 끝나기 전에는 목표에 아직 적히지 않는다. */
  sessionId(goalId: string, run: number): string | undefined {
    const stage = this.live.get(goalId);
    return stage?.run === run ? stage.session.sessionId?.() : undefined;
  }

  busy(goalId: string): boolean {
    return !!this.live.get(goalId)?.turn;
  }

  /** 도는 턴을 끊고 끝날 때까지 기다린다. */
  async interrupt(goalId: string): Promise<void> {
    const stage = this.live.get(goalId);
    if (!stage?.turn) return;
    const { turn } = stage;
    await stage.session.interrupt();
    await turn;
  }

  async close(goalId: string): Promise<void> {
    const stage = this.live.get(goalId);
    if (!stage) return;
    this.live.delete(goalId);
    if (stage.turn) await stage.session.interrupt().catch(() => {});
    await stage.session.close();
  }

  /** 원래 채팅의 단계 세션을 모두 닫는다. */
  async closeChat(workspaceId: string, chatId: string): Promise<void> {
    await Promise.all([...this.live].filter(([, s]) => s.workspaceId === workspaceId && s.chatId === chatId).map(([id]) => this.close(id)));
  }

  /** 지금 열려 있는 회차면 메모리의 대화, 아니면 세션 기록. 기록이 없으면 null. */
  async log(goal: Goal, run: number): Promise<TranscriptItem[] | null> {
    const stage = this.live.get(goal.id);
    if (stage?.run === run) return stage.items;
    const sessionId = goal.relay?.runs[run]?.sessionId;
    return sessionId ? ((await this.deps.read?.(goal.cwd, sessionId))?.items ?? null) : null;
  }
}
