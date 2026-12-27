// 총괄 비서의 대화. 서버에 하나라 어느 창에서 열어도 같은 대화·같은 세션이고, 창이 닫혀도 남는다.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, realpath, rename } from "node:fs/promises";
import path from "node:path";
import { CHIEF_MODELS, CHIEF_TEXT_MAX, type ChiefControl, type ChiefDraft, type ChiefItem, type ChiefModel, type ChiefReply, type ChiefReportKind, type ChiefState, type Goal, type GoalAction, type GoalDraftContent, type Merged, type ServerMsg } from "../../shared/protocol";
import { compareOrMerge, worktreeTarget, type CompareAnswer } from "../compareMerge";
import { ranWithoutCost } from "../goal/cost";
import { FolderBusyError } from "../goal/runner";
import type { ChatSession, OpenSessionOptions } from "../harness/manager";
import { overlaps } from "../rewind";
import { clearProject, draftContent, mentions } from "./drafts";
import { readJson, serial, writeJson } from "./jsonFile";
import type { GoalLimits } from "./limits";
import { oneLine } from "./projects";
import { CHIEF_PROMPT, CHIEF_TOOLS, createChiefTools, type ChiefSources } from "./tools";

const MAX_ITEMS = 200;
const READ: Record<string, string> = {
  mcp__chief__list_projects: "프로젝트 목록을 읽음",
  mcp__chief__project_status: "프로젝트 상태를 읽음",
  mcp__chief__read_goal: "목표 기록을 읽음",
  mcp__chief__propose_goal: "목표 초안을 만듦",
  mcp__chief__reply_to_goal: "답 전달 카드를 만듦",
  mcp__chief__pause_goal: "일시정지 카드를 만듦",
  mcp__chief__resume_goal: "재개 카드를 만듦",
  mcp__chief__stop_goal: "중단 카드를 만듦",
};
const MAX_DRAFTS_PER_TURN = 3;
const MAX_REPORTS = 200;
/** 사용자가 직접 한 일로 멈춘 것은 다시 알리지 않는다. */
const BY_USER = new Set(["일시정지", "사용자 개입", "사용자 중단", "채팅을 다시 열었거나 닫았습니다", "분업 일시정지", "연결 끊김"]);
const MOVING = /^(running|deciding|waiting)/;
const STATE: Record<Goal["status"], string> = { scheduled: "예약", running: "작업 중", deciding: "판단 중", "waiting-user": "답을 기다림", paused: "일시정지", done: "완료", stopped: "중단", failed: "실패" };
/** "#3 답" — 번호를 붙인 말은 모델을 거치지 않고 서버가 처리한다. */
const ADDRESSED = /^#(\d{1,6})(?:\s+|$)([\s\S]*)$/;

/** "#3 중단" — 번호 뒤에 이 말만 있으면 명령이다. 다른 말이 붙으면 답으로 본다. */
const COMMAND = /^(일시\s?정지|재개|중단)(?:\s?해(?:\s?줘|\s?주세요)?)?[.!]?$/;
const ACTION: Record<GoalAction, string> = { pause: "일시정지", resume: "재개", stop: "중단" };
const DONE: Record<GoalAction, string> = { pause: "일시정지했습니다. 지금 도는 작업 턴은 끝까지 가고 새 턴은 시작하지 않습니다.", resume: "재개했습니다.", stop: "중단했습니다." };
const FINISHED = new Set<Goal["status"]>(["done", "stopped", "failed"]);

/** 지금 그 동작을 할 수 없는 이유. 할 수 있으면 undefined. */
function cannot(goal: Goal, action: GoalAction): string | undefined {
  if (FINISHED.has(goal.status)) return `이미 ${STATE[goal.status]}한 목표라 아무것도 하지 않았습니다`;
  if (action === "pause" && goal.status === "paused") return "이미 일시정지한 목표라 아무것도 하지 않았습니다";
  if (action === "resume" && goal.status !== "paused") return `일시정지한 목표가 아니라(${STATE[goal.status]}) 재개하지 않았습니다`;
  return undefined;
}

/** worktree에서 끝난 목표. worktree 이름은 채팅 id와 같다(host.ts). */
const comparable = (g: Goal) => FINISHED.has(g.status) && g.cwd.split(path.sep).includes(g.chatId);

const signature = (g: Goal) => (g.status === "waiting-user" ? `waiting:${g.step}:${g.question ?? ""}` : g.status === "paused" ? `paused:${g.pauseReason ?? ""}` : g.status);

export interface ChiefDeps extends ChiefSources {
  /** 대화와 빈 작업 폴더를 두는 곳(~/.gaon/chief). */
  dir: string;
  open(o: OpenSessionOptions): ChatSession;
  limits: GoalLimits;
  /** 이어 갈 세션 기록이 남아 있는지. 없으면 늘 있다고 본다. */
  hasSession?: (cwd: string, id: string) => Promise<boolean>;
  /** 확인을 마친 프로젝트 폴더의 새 채팅에서 목표를 돌린다(host.ts). 없으면 시작할 수 없다. */
  start?: (dir: string, content: GoalDraftContent) => Promise<Goal>;
  /** 답을 기다리는 목표에 글을 전한다(host.ts). */
  reply?: (goalId: string, text: string) => Promise<void>;
  /** 비서가 돌린 목표의 일시정지·재개·중단(host.ts). 못 하면 던진다. */
  control?: (goalId: string, action: GoalAction) => Promise<void>;
  /** worktree 목표의 worktree가 있는 곳. 없으면 비교·합치기를 할 수 없다. */
  worktreeRoot?: string;
}

/** 비서가 돌린 목표의 마지막으로 본 모습. pending은 지금 답을 기다리는 소식의 번호. */
interface Watched {
  last: string;
  pending?: number;
}

/** 시작하기 전에 되물을 것. */
export type StartAnswer = Extract<ServerMsg, { type: "chief.draft.confirm" }> | undefined;

interface Saved {
  sessionId?: string;
  model: ChiefModel;
  items: ChiefItem[];
  drafts: Record<string, ChiefDraft>;
  watched: Record<string, Watched>;
  reports: Record<string, { goalId: string }>;
  replies: Record<string, ChiefReply>;
  controls: Record<string, ChiefControl>;
  /** 목표 → 합친 기록. */
  merged: Record<string, Merged>;
  seq: number;
  /** 여기까지의 소식은 읽었다. */
  seen: number;
}

const EMPTY = () => ({ drafts: {}, watched: {}, reports: {}, replies: {}, controls: {}, merged: {}, seq: 0, seen: 0 });
const record = <T>(v: unknown): Record<string, T> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, T>) : {});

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
  /** 이번 답에서 답 카드를 올린 목표. */
  private replied = new Set<string>();
  /** 목표 소식은 온 순서대로 하나씩 본다. */
  private reporting = serial();

  constructor(private deps: ChiefDeps) {}

  private get file() {
    return path.join(this.deps.dir, "chat.json");
  }

  private load(): Promise<Saved> {
    return (this.loading ??= (async () => {
      try {
        const v = (await readJson(this.file)) as Saved | undefined;
        if (v === undefined) return { model: "sonnet", items: [], ...EMPTY() };
        if (!Array.isArray(v.items) || !v.items.every((i) => typeof i?.text === "string" && ["user", "assistant", "tool", "notice", "draft", "report", "reply", "control"].includes(i.type))) throw new Error("형식이 다릅니다");
        const seq = Number.isSafeInteger(v.seq) ? v.seq : 0;
        // 읽은 자리를 적지 않던 때의 대화는 모두 읽은 것으로 본다.
        return { seen: Number.isSafeInteger(v.seen) ? v.seen : seq, items: v.items, drafts: record(v.drafts), watched: record(v.watched), reports: record(v.reports), replies: record(v.replies), controls: record(v.controls), merged: record(v.merged), seq, model: isModel(v.model) ? v.model : "sonnet", ...(typeof v.sessionId === "string" ? { sessionId: v.sessionId } : {}) };
      } catch (e) {
        console.error("비서 대화를 읽지 못해 .bad로 옮깁니다:", e);
        await rename(this.file, `${this.file}.bad`).catch(() => {});
        return { model: "sonnet" as const, ...EMPTY(), items: [{ type: "notice" as const, text: "지난 대화를 읽지 못해 새로 시작합니다. 파일은 chat.json.bad로 남겼습니다." }] };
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
    const asking = (goalId: string) => goals.find((g) => g.id === goalId && g.status === "waiting-user" && !!g.question);
    const reports = Object.fromEntries(
      Object.entries(chat.reports).map(([n, r]) => {
        const goal = goals.find((g) => g.id === r.goalId);
        // 끝났거나 실패한 목표에 답하면 이어지는 초안이 된다.
        const open = goal?.status === "done" || goal?.status === "failed" || (chat.watched[r.goalId]?.pending === Number(n) && !!asking(r.goalId));
        return [n, { goalId: r.goalId, open }];
      }),
    );
    const replies = Object.fromEntries(
      Object.entries(chat.replies).map(([id, r]) => [id, { ...r, open: r.status === "open" && chat.watched[r.goalId]?.pending === r.report && !!asking(r.goalId) }]),
    );
    const controls = Object.fromEntries(
      Object.entries(chat.controls).map(([id, c]) => {
        const goal = goals.find((g) => g.id === c.goalId);
        return [id, { ...c, open: c.status === "open" && !!goal && !cannot(goal, c.action) }];
      }),
    );
    const compares: NonNullable<ChiefState["compares"]> = {};
    for (const g of goals) {
      const project = projects.find((p) => p.path === g.workspaceId);
      if (!chat.watched[g.id] || !project || !comparable(g)) continue;
      const merged = chat.merged[g.id];
      compares[g.id] = { target: `${oneLine(project.name, 80)} · '${oneLine(g.text, 80)}'`, status: g.status, ...(merged ? { merged } : {}) };
    }
    const unread = chat.items.filter((i) => i.type === "report" && i.report! > chat.seen).length;
    return { ...(unread ? { unread } : {}), items: [...chat.items], model: chat.model, busy: this.busy, drafts, reports, replies, controls, ...(Object.keys(compares).length ? { compares } : {}), projects };
  }

  /** 사용자가 이 번호의 소식까지 봤다. 뒤로 가지 않고, 아직 없는 소식을 미리 읽지 않는다. */
  async seen(report: unknown): Promise<void> {
    if (!Number.isSafeInteger(report) || (report as number) < 0) throw new Error("소식 번호가 아닙니다");
    const chat = await this.load();
    const seen = Math.min(report as number, chat.seq);
    if (seen <= chat.seen) return;
    chat.seen = seen;
    await this.save(chat);
    await this.publish();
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

  private async add(chat: Saved, type: ChiefItem["type"], text: string, ref: Pick<ChiefItem, "draftId" | "report" | "kind" | "replyId" | "controlId"> = {}): Promise<void> {
    chat.items.push({ type, text, ...ref });
    for (const gone of chat.items.splice(0, chat.items.length - MAX_ITEMS)) {
      if (gone.draftId) delete chat.drafts[gone.draftId];
      if (gone.replyId) delete chat.replies[gone.replyId];
      if (gone.controlId) delete chat.controls[gone.controlId];
    }
    for (const n of Object.keys(chat.reports).slice(0, -MAX_REPORTS)) delete chat.reports[n];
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
      chief: { tools: () => createChiefTools(this.deps, (draft) => this.propose(chat, draft), (goalId) => this.replyTo(chat, goalId), (goalId, action) => this.controlCard(chat, goalId, action)), allowed: CHIEF_TOOLS, systemPrompt: CHIEF_PROMPT },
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
      const addressed = ADDRESSED.exec(text);
      const command = addressed && COMMAND.exec(addressed[2]!.trim());
      if (command) await this.command(chat, Number(addressed[1]), command[1] === "재개" ? "resume" : command[1] === "중단" ? "stop" : "pause");
      else if (addressed) await this.answer(chat, Number(addressed[1]), addressed[2]!.trim());
      else await this.turn(chat, text);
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
    await this.add(chat, "draft", "", { draftId: id });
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
  async start(draftId: unknown, raw: unknown, token?: unknown): Promise<StartAnswer> {
    const next = await this.claim(draftId, raw, token);
    if (typeof next !== "function") return next;
    await next();
    return undefined;
  }

  /** 초안을 "starting"으로 잡고 남은 일을 돌려준다. worktree 준비는 오래 걸릴 수 있어 그동안 다른 초안을 막지 않는다. */
  private claim(draftId: unknown, raw: unknown, token?: unknown): Promise<StartAnswer | (() => Promise<void>)> {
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
      delete draft.worktree;
      delete draft.error;
      delete draft.folderBusy;
      Object.assign(draft, content, { status: "starting" });
      // 시작하기 전에 적는다: 적지 못하면 시작하지 않고, 여기서 앱이 꺼져도 다시 시작하지 않는다.
      try {
        await this.writing(() => writeJson(this.file, chat));
      } catch (e) {
        draft.status = "open";
        throw e;
      }
      const { start } = this.deps;
      return async () => {
        await this.publish();
        try {
          draft.goalId = (await start(project.path, content)).id;
          draft.status = "started";
        } catch (e) {
          draft.status = "open";
          draft.error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
          if (e instanceof FolderBusyError) draft.folderBusy = true;
        }
        await this.save(chat);
        await this.publish();
      };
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

  /** 목록에 있고 그대로인 프로젝트의 목표만 다룬다. */
  private async projectOf(goal: Goal) {
    const listed = (await this.deps.projects.list()).find((p) => p.path === goal.workspaceId);
    if (!listed) throw new Error("목록에 없는 프로젝트의 목표입니다. 아무것도 하지 않았습니다");
    return this.deps.projects.resolve(listed.id);
  }

  private async nameOf(goal: Goal): Promise<string> {
    const listed = (await this.deps.projects.list()).find((p) => p.path === goal.workspaceId);
    return oneLine(listed?.name ?? path.basename(goal.workspaceId), 80);
  }

  private async label(goal: Goal): Promise<string> {
    return `${await this.nameOf(goal)} · '${oneLine(goal.text, 80)}'`;
  }

  /** 호스트의 목표가 바뀌었다. 사람을 기다리거나 끝나거나 실패하거나 스스로 멈추면 대화에 알린다. 글은 코드가 만든다. */
  observe(goal: Goal): Promise<void> {
    return this.reporting(async () => {
      const chat = await this.load();
      const seen = chat.watched[goal.id];
      const last = signature(goal);
      if (seen?.last === last) return this.publish();
      chat.watched[goal.id] = { last };
      let what: string | undefined;
      if (goal.status === "waiting-user") what = goal.question ? `답을 기다립니다: ${oneLine(goal.question, 1000)}` : "권한 승인을 기다립니다. 채팅을 열어 답해 주세요(비서는 대신 답하지 않습니다)";
      else if (goal.status === "done") what = `끝났습니다. ${oneLine(goal.log.filter((l) => l.action === "done" || l.action === "verify").map((l) => l.note).join(" / "), 500)}`;
      else if (goal.status === "failed") what = `실패했습니다: ${oneLine(goal.pauseReason ?? "", 500)}`;
      else if (goal.status === "paused" && !BY_USER.has(goal.pauseReason ?? "")) what = `일시정지했습니다: ${oneLine(goal.pauseReason ?? "", 500)}`;
      if (what) await this.report(chat, goal, goal.status === "waiting-user" ? "waiting" : (goal.status as "done" | "failed" | "paused"), what);
      await this.save(chat);
      await this.publish();
    }).catch((e) => console.error("목표 소식을 적지 못했습니다:", e));
  }

  private async report(chat: Saved, goal: Goal, kind: ChiefReportKind, what: string): Promise<void> {
    const n = ++chat.seq;
    chat.reports[n] = { goalId: goal.id };
    const answerable = goal.status === "waiting-user" && !!goal.question;
    if (answerable) chat.watched[goal.id]!.pending = n;
    await this.add(chat, "report", `#${n} ${await this.label(goal)} — ${what}${answerable ? `\n"#${n} 답"처럼 보내면 이 목표에 전달합니다.` : ""}`, { report: n, kind });
  }

  /** 앱을 다시 켰다. 돌거나 기다리던 목표는 일시정지로 읽히므로 알린다. */
  restore(): Promise<void> {
    return this.reporting(async () => {
      const chat = await this.load();
      for (const goal of await this.deps.goals.all()) {
        const seen = chat.watched[goal.id];
        if (!seen || !MOVING.test(seen.last) || goal.status !== "paused") continue;
        chat.watched[goal.id] = { last: signature(goal) };
        await this.report(chat, goal, "paused", "앱을 다시 켜서 일시정지했습니다. 채팅을 열어 재개할 수 있습니다");
      }
      await this.save(chat);
    }).catch((e) => console.error("멈춘 목표를 알리지 못했습니다:", e));
  }

  /** "#번호 답". 대상은 서버가 확인하고, 할 수 없으면 아무것도 하지 않고 이유를 알린다. */
  private async answer(chat: Saved, n: number, text: string): Promise<void> {
    const tell = (why: string) => this.add(chat, "notice", why);
    try {
      const report = chat.reports[n];
      if (!report) return await tell(`#${n} 소식이 없습니다. 아무것도 하지 않았습니다.`);
      const goal = (await this.deps.goals.all()).find((g) => g.id === report.goalId);
      if (!goal) return await tell(`#${n}의 목표가 없습니다. 아무것도 하지 않았습니다.`);
      const project = await this.projectOf(goal);
      const label = await this.label(goal);
      if (!text) return await tell(`#${n} 뒤에 답할 말을 적어 주세요.`);
      if (goal.status === "done" || goal.status === "failed") return await this.followUp(chat, goal, project.id, text);
      if (goal.status === "stopped") return await tell(`${label}은(는) 중단한 목표라 아무것도 하지 않았습니다.`);
      if (goal.status !== "waiting-user") return await tell(`${label}은(는) 답을 기다리지 않아(${STATE[goal.status]}${goal.pauseReason ? `: ${goal.pauseReason}` : ""}) 전달하지 않았습니다. 명령은 "#${n} 일시정지·재개·중단"처럼 그 말만 적어 주세요.`);
      if (!goal.question) return await tell(`${label}은(는) 권한 승인을 기다립니다. 비서는 권한에 답하지 않으니 채팅을 열어 답해 주세요.`);
      if (chat.watched[goal.id]?.pending !== n) return await tell(`#${n}은 지난 질문입니다. 아무것도 전달하지 않았습니다.`);
      await this.deliver(chat, goal, text);
    } catch (e) {
      await tell(e instanceof Error ? e.message : String(e));
    }
  }

  /** 사용자가 직접 쓴 "#번호 일시정지·재개·중단". 대상과 동작이 분명해 바로 한다. */
  private async command(chat: Saved, n: number, action: GoalAction): Promise<void> {
    try {
      const report = chat.reports[n];
      if (!report) return await this.add(chat, "notice", `#${n} 소식이 없습니다. 아무것도 하지 않았습니다.`);
      await this.perform(chat, report.goalId, action);
    } catch (e) {
      await this.add(chat, "notice", e instanceof Error ? e.message : String(e));
    }
  }

  /** 비서가 시작했고 목록의 프로젝트에 있는 목표. */
  private async controllable(chat: Saved, goalId: string): Promise<Goal> {
    const goal = (await this.deps.goals.all()).find((g) => g.id === goalId);
    if (!goal) throw new Error("없는 목표입니다. 아무것도 하지 않았습니다");
    if (!chat.watched[goal.id]) throw new Error("비서가 시작한 목표가 아닙니다. 아무것도 하지 않았습니다");
    await this.projectOf(goal);
    return goal;
  }

  /** 끝난 worktree 목표에서 바뀐 것. 아무것도 바꾸지 않는다. */
  compare(goalId: unknown): Promise<CompareAnswer> {
    return this.compareOr(goalId);
  }

  /** 사용자가 비교 창에서 "합치기"를 눌렀다. 비서 모델의 도구와 "#번호" 명령에는 이 길이 없다. */
  merge(goalId: unknown, seen: unknown): Promise<CompareAnswer> {
    return this.compareOr(goalId, { seen });
  }

  /** 할 수 없는 이유도 비교 창에 보이게 답으로 돌려준다. */
  private compareOr(goalId: unknown, merge?: { seen: unknown }): Promise<CompareAnswer> {
    return this.compareGoal(goalId, merge).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
  }

  private async compareGoal(goalId: unknown, merge?: { seen: unknown }): Promise<CompareAnswer> {
    const chat = await this.load();
    const goal = await this.controllable(chat, goalId as string);
    if (!FINISHED.has(goal.status)) throw new Error("목표가 끝난 뒤에 비교하고 합칠 수 있습니다");
    if (!comparable(goal)) throw new Error("worktree에서 한 목표가 아니라 비교할 수 없습니다");
    if (!this.deps.worktreeRoot) throw new Error("worktree를 쓸 수 없는 서버입니다");
    const target = await worktreeTarget(goal.workspaceId, this.deps.worktreeRoot, goal.chatId, "비서");
    if (!merge) return compareOrMerge(target);
    return compareOrMerge(target, {
      seen: merge.seen,
      name: oneLine(goal.text, 60),
      merged: chat.merged[goal.id],
      goalIn: (top) => this.goalIn([top, ...(target.worktree ? [target.worktree] : [])]),
      mark: async (merged) => {
        chat.merged[goal.id] = merged;
        await this.add(chat, "notice", `${await this.label(goal)}: ${merged.into}에 합쳤습니다(${merged.commit.slice(0, 10)}).`);
        await this.save(chat);
      },
    });
  }

  /** 이 폴더들에서 도는 목표가 있는가(창·비서·분업 모두). 창은 링크를 거친 경로로 열었을 수 있다. */
  private async goalIn(dirs: string[]): Promise<boolean> {
    for (const g of await this.deps.goals.all()) {
      if (!MOVING.test(g.status)) continue;
      const at = new Set([{ cwd: await realpath(g.cwd).catch(() => g.cwd) }]);
      if (dirs.some((d) => overlaps(at, d))) return true;
    }
    return false;
  }

  private async perform(chat: Saved, goalId: string, action: GoalAction): Promise<void> {
    const goal = await this.controllable(chat, goalId);
    const label = await this.label(goal);
    const why = cannot(goal, action);
    if (why) throw new Error(`${label}: ${why}`);
    if (!this.deps.control) throw new Error("목표를 제어할 수 없는 서버입니다");
    await this.deps.control(goal.id, action);
    await this.add(chat, "notice", `${label}: ${DONE[action]}`);
  }

  /** 그 목표를 가리키는 번호. 소식이 없었으면 새로 매긴다. */
  private numberOf(chat: Saved, goalId: string): number {
    const last = Object.keys(chat.reports).map(Number).filter((n) => chat.reports[n]!.goalId === goalId).at(-1);
    if (last !== undefined) return last;
    const n = ++chat.seq;
    chat.reports[n] = { goalId };
    return n;
  }

  /** 모델이 고른 일시정지·재개·중단은 카드만 올린다. */
  private async controlCard(chat: Saved, goalId: string, action: GoalAction): Promise<string> {
    if (!this.busy) throw new Error("사용자의 말에 답하는 중에만 카드를 만듭니다");
    const once = `${action}:${goalId}`;
    if (this.replied.has(once)) throw new Error("이 카드는 이미 올렸습니다");
    const goal = await this.controllable(chat, goalId);
    const why = cannot(goal, action);
    if (why) throw new Error(why);
    const listed = new Set((await this.deps.projects.list()).map((p) => p.path));
    const able = (await this.deps.goals.all()).filter((g) => chat.watched[g.id] && listed.has(g.workspaceId) && !cannot(g, action));
    const said = [...chat.items].reverse().find((i) => i.type === "user")?.text ?? "";
    const names = await Promise.all(able.map((g) => this.nameOf(g)));
    const named = able.filter((_, i) => mentions(said, names[i]!));
    const candidates = named.length ? named : able;
    if (candidates.length !== 1 || candidates[0]!.id !== goal.id) {
      const list = await Promise.all(able.map(async (g) => `#${this.numberOf(chat, g.id)} ${await this.label(g)} (${STATE[g.status]})`));
      await this.add(chat, "notice", `어느 목표를 ${ACTION[action]}할까요? ${list.join(", ")}\n"#번호 ${ACTION[action]}"처럼 적어 주세요.`);
      await this.save(chat);
      throw new Error("어느 목표인지 분명하지 않습니다. 사용자에게 물으세요");
    }
    this.replied.add(once);
    const id = randomUUID();
    chat.controls[id] = { id, goalId, action, target: await this.label(goal), status: "open" };
    await this.add(chat, "control", "", { controlId: id });
    await this.save(chat);
    return `${ACTION[action]} 카드를 보여 줬습니다. 사용자가 눌러야 실행됩니다.`;
  }

  /** 사용자가 카드에서 눌렀다. 한 번만 실행한다. */
  sendControl(controlId: unknown): Promise<void> {
    return this.deciding(async () => {
      const chat = await this.load();
      const card = typeof controlId === "string" && Object.hasOwn(chat.controls, controlId) ? chat.controls[controlId] : undefined;
      if (!card) throw new Error("없는 카드입니다");
      if (card.status !== "open") throw new Error("이미 실행한 카드입니다");
      card.status = "done";
      delete card.error;
      // 실행하기 전에 적는다: 다시 켜도 같은 카드로 두 번 실행하지 않는다.
      await this.writing(() => writeJson(this.file, chat));
      try {
        await this.perform(chat, card.goalId, card.action);
      } catch (e) {
        card.status = "open";
        card.error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
      }
      await this.save(chat);
      await this.publish();
    });
  }

  private async deliver(chat: Saved, goal: Goal, text: string): Promise<void> {
    if (!this.deps.reply) throw new Error("답을 전달할 수 없는 서버입니다");
    delete chat.watched[goal.id]?.pending;
    await this.deps.reply(goal.id, text);
    await this.add(chat, "notice", `${await this.label(goal)}에 전달했습니다: ${text}`);
  }

  /** 끝난 목표는 다시 돌지 않는다. 이어서 할 초안만 올린다. */
  private async followUp(chat: Saved, goal: Goal, projectId: string, text: string): Promise<void> {
    const content = draftContent({ projectId, text: `${text}\n\n(이어지는 일. 이전 목표: ${oneLine(goal.text, 500)})`.slice(0, 4000) });
    const id = randomUUID();
    chat.drafts[id] = { ...content, id, status: "open" };
    await this.add(chat, "notice", `${await this.label(goal)}은(는) 끝난 목표라 전달하지 않았습니다. 이어서 하려면 아래 초안을 고쳐 "시작"을 눌러 주세요.`);
    await this.add(chat, "draft", "", { draftId: id });
  }

  /** 모델이 고른 목표에 사용자의 말을 보내는 카드를 올린다. 보내지 않는다. */
  private async replyTo(chat: Saved, goalId: string): Promise<string> {
    if (!this.busy) throw new Error("사용자의 말에 답하는 중에만 답 카드를 만듭니다");
    if (this.replied.has(goalId)) throw new Error("이 목표의 답 카드는 이미 올렸습니다");
    const goals = await this.deps.goals.all();
    const goal = goals.find((g) => g.id === goalId);
    if (!goal) throw new Error("없는 목표입니다");
    if (!chat.watched[goal.id]) throw new Error("비서가 시작한 목표가 아닙니다");
    await this.projectOf(goal);
    if (goal.status !== "waiting-user" || !goal.question) throw new Error(`답을 기다리는 목표가 아닙니다(${STATE[goal.status]})`);
    const said = [...chat.items].reverse().find((i) => i.type === "user")?.text ?? "";
    const waiting = goals.filter((g) => g.status === "waiting-user" && g.question && chat.watched[g.id]?.pending !== undefined);
    const names = await Promise.all(waiting.map((g) => this.nameOf(g)));
    const named = waiting.filter((_, i) => mentions(said, names[i]!));
    const candidates = named.length ? named : waiting;
    if (candidates.length !== 1 || candidates[0]!.id !== goal.id) {
      const list = await Promise.all(waiting.map(async (g) => `#${chat.watched[g.id]!.pending} ${await this.label(g)}`));
      await this.add(chat, "notice", `어느 목표에 답할까요? ${list.join(", ")}\n"#번호 답"처럼 번호를 앞에 적어 주세요.`);
      await this.save(chat);
      throw new Error("어느 목표인지 분명하지 않습니다. 사용자에게 물으세요");
    }
    this.replied.add(goalId);
    const id = randomUUID();
    chat.replies[id] = { id, report: chat.watched[goal.id]!.pending!, goalId, text: said, target: await this.label(goal), status: "open" };
    await this.add(chat, "reply", "", { replyId: id });
    await this.save(chat);
    return "답 전달 카드를 보여 줬습니다. 사용자가 '보내기'를 눌러야 전달됩니다.";
  }

  /** 사용자가 답 카드의 "보내기"를 눌렀다. 카드의 글을 그 질문에만 한 번 보낸다. */
  sendReply(replyId: unknown): Promise<void> {
    return this.deciding(async () => {
      const chat = await this.load();
      const reply = typeof replyId === "string" && Object.hasOwn(chat.replies, replyId) ? chat.replies[replyId] : undefined;
      if (!reply) throw new Error("없는 답 카드입니다");
      if (reply.status !== "open") throw new Error("이미 보낸 답입니다");
      const goal = (await this.deps.goals.all()).find((g) => g.id === reply.goalId);
      if (!goal) throw new Error("없는 목표입니다");
      await this.projectOf(goal);
      if (goal.status !== "waiting-user" || !goal.question || chat.watched[goal.id]?.pending !== reply.report) throw new Error("지난 질문입니다. 아무것도 전달하지 않았습니다");
      reply.status = "sent";
      // 보내기 전에 적는다: 다시 켜도 같은 카드로 두 번 보내지 않는다.
      await this.writing(() => writeJson(this.file, chat));
      await this.deliver(chat, goal, reply.text);
      await this.save(chat);
      await this.publish();
    });
  }

  private async turn(chat: Saved, text: string): Promise<void> {
    this.proposed = 0;
    this.replied.clear();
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
