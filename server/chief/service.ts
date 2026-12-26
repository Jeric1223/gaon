// 총괄 비서의 대화. 서버에 하나라 어느 창에서 열어도 같은 대화·같은 세션이고, 창이 닫혀도 남는다.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { CHIEF_MODELS, CHIEF_TEXT_MAX, type ChiefDraft, type ChiefItem, type ChiefModel, type ChiefState, type Goal, type GoalDraftContent, type ServerMsg } from "../../shared/protocol";
import { ranWithoutCost } from "../goal/cost";
import type { ChatSession, OpenSessionOptions } from "../harness/manager";
import { clearProject, draftContent } from "./drafts";
import { readJson, serial, writeJson } from "./jsonFile";
import type { GoalLimits } from "./limits";
import { CHIEF_PROMPT, CHIEF_TOOLS, createChiefTools, type ChiefSources } from "./tools";

const MAX_ITEMS = 200;
const READ: Record<string, string> = {
  mcp__chief__list_projects: "프로젝트 목록을 읽음",
  mcp__chief__project_status: "프로젝트 상태를 읽음",
  mcp__chief__read_goal: "목표 기록을 읽음",
  mcp__chief__propose_goal: "목표 초안을 만듦",
};
const MAX_DRAFTS_PER_TURN = 3;

export interface ChiefDeps extends ChiefSources {
  /** 대화와 빈 작업 폴더를 두는 곳(~/.gaon/chief). */
  dir: string;
  open(o: OpenSessionOptions): ChatSession;
  limits: GoalLimits;
  /** 이어 갈 세션 기록이 남아 있는지. 없으면 늘 있다고 본다. */
  hasSession?: (cwd: string, id: string) => Promise<boolean>;
  /** 확인을 마친 프로젝트 폴더의 새 채팅에서 목표를 돌린다(host.ts). 없으면 시작할 수 없다. */
  start?: (dir: string, content: GoalDraftContent) => Promise<Goal>;
}

/** 시작하기 전에 되물을 것. */
export type StartAnswer = Extract<ServerMsg, { type: "chief.draft.confirm" }> | undefined;

interface Saved {
  sessionId?: string;
  model: ChiefModel;
  items: ChiefItem[];
  drafts: Record<string, ChiefDraft>;
}

const isModel = (v: unknown): v is ChiefModel => CHIEF_MODELS.includes(v as ChiefModel);

export class ChiefService {
  private loading?: Promise<Saved>;
  private session?: ChatSession;
  private busy = false;
  private listeners = new Set<(s: ChiefState) => void>();
  private writing = serial();
  /** 초안을 바꾸는 일(시작·취소)은 하나씩 한다. 두 창에서 동시에 눌러도 한 번만 시작한다. */
  private deciding = serial();
  /** 초안 → 되물은 확인(한 번만 쓴다). 다시 켜면 사라져 다시 확인받는다. */
  private asked = new Map<string, { token: string; hash: string }>();
  private proposed = 0;

  constructor(private deps: ChiefDeps) {}

  private get file() {
    return path.join(this.deps.dir, "chat.json");
  }

  private load(): Promise<Saved> {
    return (this.loading ??= (async () => {
      try {
        const v = (await readJson(this.file)) as Saved | undefined;
        if (v === undefined) return { model: "sonnet", items: [], drafts: {} };
        if (!Array.isArray(v.items) || !v.items.every((i) => typeof i?.text === "string" && ["user", "assistant", "tool", "notice", "draft"].includes(i.type))) throw new Error("형식이 다릅니다");
        return { items: v.items, drafts: v.drafts && typeof v.drafts === "object" ? v.drafts : {}, model: isModel(v.model) ? v.model : "sonnet", ...(typeof v.sessionId === "string" ? { sessionId: v.sessionId } : {}) };
      } catch (e) {
        console.error("비서 대화를 읽지 못해 .bad로 옮깁니다:", e);
        await rename(this.file, `${this.file}.bad`).catch(() => {});
        return { model: "sonnet" as const, drafts: {}, items: [{ type: "notice" as const, text: "지난 대화를 읽지 못해 새로 시작합니다. 파일은 chat.json.bad로 남겼습니다." }] };
      }
    })());
  }

  private save(chat: Saved): Promise<void> {
    return this.writing(() => writeJson(this.file, chat)).catch((e) => console.error("비서 대화를 저장하지 못했습니다:", e));
  }

  async state(): Promise<ChiefState> {
    const chat = await this.load();
    const goals = await this.deps.goals.all().catch(() => []);
    const drafts = Object.fromEntries(
      Object.entries(chat.drafts).map(([id, d]) => {
        const goal = goals.find((g) => g.id === d.goalId);
        const reason = goal && goal.status !== "done" ? goal.pauseReason : undefined;
        return [id, { ...d, ...(goal ? { goalStatus: goal.status } : {}), ...(reason ? { goalReason: reason } : {}) }];
      }),
    );
    const projects = (await this.deps.projects.list()).map((p) => ({ id: p.id, name: p.name, path: p.path }));
    return { items: [...chat.items], model: chat.model, busy: this.busy, drafts, projects };
  }

  subscribe(fn: (s: ChiefState) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** 대화나 목표 상태가 바뀌었다. */
  async publish(): Promise<void> {
    const state = await this.state();
    for (const fn of this.listeners) fn(state);
  }

  private async add(chat: Saved, type: ChiefItem["type"], text: string, draftId?: string): Promise<void> {
    chat.items.push({ type, text, ...(draftId ? { draftId } : {}) });
    for (const gone of chat.items.splice(0, chat.items.length - MAX_ITEMS)) if (gone.draftId) delete chat.drafts[gone.draftId];
    await this.publish();
  }

  async setModel(model: unknown): Promise<void> {
    if (!isModel(model)) throw new Error("고를 수 없는 모델입니다");
    const chat = await this.load();
    chat.model = model;
    this.session?.configure?.({ model });
    await this.save(chat);
    await this.publish();
  }

  private async openSession(chat: Saved): Promise<ChatSession> {
    const cwd = path.join(this.deps.dir, "work");
    await mkdir(cwd, { recursive: true, mode: 0o700 });
    let resume = chat.sessionId;
    if (resume && this.deps.hasSession && !(await this.deps.hasSession(cwd, resume))) resume = undefined;
    if (!resume && chat.items.some((i) => i.type === "assistant")) await this.add(chat, "notice", "이전 대화의 맥락은 이어 가지 못합니다. 새 맥락으로 답합니다.");
    if (!resume) delete chat.sessionId;
    const session = this.deps.open({
      harness: "claude",
      cwd,
      mcp: undefined,
      chief: { tools: () => createChiefTools(this.deps, (draft) => this.propose(chat, draft)), allowed: CHIEF_TOOLS, systemPrompt: CHIEF_PROMPT },
      costs: this.deps.limits.sessions,
      askPermission: async () => ({ allow: false }),
      ...(resume ? { resume } : {}),
    });
    session.configure?.({ model: chat.model });
    return session;
  }

  /** 사용자의 말을 받는다. 거절은 던지고, 받은 뒤의 답은 구독으로 간다. 답이 끝나면 풀린다. */
  async send(text: unknown): Promise<void> {
    if (typeof text !== "string" || !text.trim() || text.length > CHIEF_TEXT_MAX) throw new Error(`비서에게는 ${CHIEF_TEXT_MAX}자까지의 글을 보낼 수 있습니다`);
    // 두 창에서 동시에 보내도 세션이 둘 생기지 않게, 기다리기 전에 표시한다.
    if (this.busy) throw new Error("비서가 답하는 중입니다. 끝난 뒤에 다시 보내 주세요");
    this.busy = true;
    try {
      const chat = await this.load();
      await this.add(chat, "user", text);
      await this.save(chat);
      await this.turn(chat, text);
    } finally {
      this.busy = false;
      await this.publish();
    }
  }

  /** 모델의 초안을 카드로 올린다. 아무것도 시작하지 않는다. */
  private async propose(chat: Saved, raw: Record<string, unknown>): Promise<string> {
    if (!this.busy) throw new Error("사용자의 말에 답하는 중에만 초안을 만듭니다");
    if (this.proposed >= MAX_DRAFTS_PER_TURN) throw new Error(`초안은 한 번의 답에 ${MAX_DRAFTS_PER_TURN}개까지입니다`);
    const content = draftContent({ ...raw, autonomy: "ask-user" });
    const project = await this.deps.projects.resolve(content.projectId);
    this.proposed++;
    const said = [...chat.items].reverse().find((i) => i.type === "user")?.text ?? "";
    const chosen = clearProject(said, await this.deps.projects.list(), project.id);
    const { projectId: _, ...rest } = content;
    const id = randomUUID();
    chat.drafts[id] = { ...rest, id, status: "open", ...(chosen ? { projectId: chosen } : {}) };
    if (!chosen) await this.add(chat, "notice", "어느 프로젝트에서 할까요? 말씀만으로는 분명하지 않아 카드의 프로젝트를 비워 뒀습니다.");
    await this.add(chat, "draft", "", id);
    await this.save(chat);
    return chosen
      ? "초안 카드를 보여 줬습니다. 사용자가 '시작'을 눌러야 실행됩니다."
      : "초안 카드를 보여 줬지만 어느 프로젝트인지 분명하지 않아 프로젝트를 비워 뒀습니다. 사용자에게 어느 프로젝트인지 물으세요.";
  }

  private openDraft(chat: Saved, id: unknown): ChiefDraft {
    const draft = typeof id === "string" && Object.hasOwn(chat.drafts, id) ? chat.drafts[id] : undefined;
    if (!draft) throw new Error("없는 초안입니다");
    if (draft.status !== "open") throw new Error("이미 시작했거나 취소한 초안입니다");
    return draft;
  }

  /**
   * 사용자가 카드에서 "시작"을 눌렀다. 받은 내용 그대로 시작한다. 완료 검사 명령이 있으면 먼저 되묻고,
   * 같은 내용·같은 프로젝트 폴더에 그 확인이 함께 와야 시작한다.
   */
  start(draftId: unknown, raw: unknown, token?: unknown): Promise<StartAnswer> {
    return this.deciding(async () => {
      const chat = await this.load();
      const draft = this.openDraft(chat, draftId);
      const content = draftContent(raw);
      const project = await this.deps.projects.resolve(content.projectId);
      if (content.verify) {
        const hash = createHash("sha256").update(JSON.stringify([draft.id, project.path, content])).digest("hex");
        const asked = this.asked.get(draft.id);
        this.asked.delete(draft.id);
        if (!asked || asked.token !== token || asked.hash !== hash) {
          const next = { token: randomUUID(), hash };
          this.asked.set(draft.id, next);
          return { type: "chief.draft.confirm", draftId: draft.id, token: next.token, content, project: { name: project.name, path: project.path } };
        }
      }
      if (!this.deps.start) throw new Error("목표를 시작할 수 없는 서버입니다");
      delete draft.verify;
      delete draft.maxUsd;
      delete draft.error;
      Object.assign(draft, content, { status: "starting" });
      // 시작하기 전에 적는다: 적지 못하면 시작하지 않고, 여기서 앱이 꺼져도 다시 시작하지 않는다.
      try {
        await this.writing(() => writeJson(this.file, chat));
      } catch (e) {
        draft.status = "open";
        throw e;
      }
      try {
        draft.goalId = (await this.deps.start(project.path, content)).id;
        draft.status = "started";
      } catch (e) {
        draft.status = "open";
        draft.error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
      }
      await this.save(chat);
      await this.publish();
      return undefined;
    });
  }

  cancel(draftId: unknown): Promise<void> {
    return this.deciding(async () => {
      const chat = await this.load();
      this.openDraft(chat, draftId).status = "cancelled";
      this.asked.delete(draftId as string);
      await this.save(chat);
      await this.publish();
    });
  }

  private async turn(chat: Saved, text: string): Promise<void> {
    this.proposed = 0;
    let cost: number | undefined;
    let failure: string | undefined;
    try {
      this.session ??= await this.openSession(chat);
      for await (const e of this.session.send(text)) {
        if (e.type === "text") await this.add(chat, "assistant", e.text);
        else if (e.type === "tool" && e.status === "started") await this.add(chat, "tool", READ[e.name] ?? "도구를 씀");
        else if (e.type === "done" || e.type === "error") {
          cost = e.costUsd;
          if (e.sessionId) chat.sessionId = e.sessionId;
          if (e.type === "error") {
            failure = e.kind;
            await this.add(chat, "notice", e.kind === "needs-login" ? "claude에 로그인해 주세요 (터미널에서 claude 실행 후 /login)" : `비서가 답하지 못했습니다: ${e.message.slice(0, 500)}`);
          }
        }
      }
    } catch (e) {
      failure = "failed";
      await this.add(chat, "notice", `비서가 답하지 못했습니다: ${(e instanceof Error ? e.message : String(e)).slice(0, 500)}`);
    }
    // 실패한 세션은 버리고 다음에 저장한 id로 다시 잇는다. 다시 보내는 것은 사용자가 정한다.
    if (failure) await this.drop();
    await this.charge(chat, cost, failure);
    await this.save(chat);
  }

  /** 비서의 비용도 하루 비용에 든다. 대화는 상한에 닿아도 막지 않고 알린다(무엇이 돌고 있는지는 물을 수 있어야 한다). */
  private async charge(chat: Saved, cost: number | undefined, failure: string | undefined): Promise<void> {
    const { limits } = this.deps;
    const { dailyUsd } = await limits.settings();
    const spent = () => limits.spentToday().catch(() => undefined);
    const before = await spent();
    if (cost !== undefined) await limits.spend(cost);
    else if (ranWithoutCost(cost, failure)) await limits.unknown("chief");
    const after = await spent();
    if (before !== undefined && after !== undefined && before < dailyUsd && after >= dailyUsd) {
      await this.add(chat, "notice", `오늘 비용이 하루 상한($${dailyUsd})에 닿았습니다. 새 목표는 시작하지 않습니다. 비서 대화는 계속할 수 있고 그 비용도 더합니다.`);
    }
  }

  private async drop(): Promise<void> {
    const session = this.session;
    this.session = undefined;
    await session?.close().catch(() => {});
  }

  async stop(): Promise<void> {
    if (this.busy) await this.session?.interrupt();
  }

  async close(): Promise<void> {
    await this.drop();
    await this.writing(async () => {});
  }
}
