import { randomUUID } from "node:crypto";
import type { Goal, GoalStart } from "../../shared/protocol";
import type { PermissionReply } from "../harness/manager";
import { fitsJudge, type Judge } from "./judge";
import type { GoalStore } from "./store";

export interface TurnResult {
  reply: string;
  costUsd?: number;
  error?: "failed" | "limit" | "needs-login" | "not-installed" | "refused";
  interrupted?: boolean;
}

/** 루프가 바깥에 시키는 일. Connection이 구현한다. */
export interface GoalHost {
  instruct(goal: Goal, text: string): Promise<TurnResult>;
  diffStat(cwd: string): Promise<string>;
  changed(goal: Goal): void;
}

/** 목표 하나의 실행 상태(저장하지 않는다). */
interface Run {
  /** 일시정지·중단·재개마다 올린다. await 뒤에 값이 다르면 그 결과는 버린다. */
  gen: number;
  lastReply: string;
  userNotes: string[];
  errors: number;
}

const FINISHED = new Set<Goal["status"]>(["done", "stopped", "failed"]);
const MOVING = new Set<Goal["status"]>(["running", "deciding", "waiting-user"]);

export class GoalRunner {
  private runs = new Map<string, Run>();
  constructor(private store: GoalStore, private judge: Judge, private host: GoalHost, private now: () => number = Date.now) {}

  private run(id: string): Run {
    let r = this.runs.get(id);
    if (!r) this.runs.set(id, (r = { gen: 0, lastReply: "", userNotes: [], errors: 0 }));
    return r;
  }

  private async save(goal: Goal): Promise<void> {
    goal.updatedAt = this.now();
    this.host.changed(structuredClone(goal));
    await this.store.put(goal);
  }

  private async get(id: string): Promise<Goal> {
    const goal = (await this.store.all()).find((g) => g.id === id);
    if (!goal) throw new Error("없는 목표입니다");
    return goal;
  }

  async list(workspaceId: string): Promise<Goal[]> {
    return (await this.store.all()).filter((g) => g.workspaceId === workspaceId);
  }

  /** 그 채팅의 끝나지 않은 목표. */
  async active(workspaceId: string, chatId: string): Promise<Goal | undefined> {
    return (await this.list(workspaceId)).filter((g) => g.chatId === chatId && !FINISHED.has(g.status)).pop();
  }

  async start(a: GoalStart & { workspaceId: string; chatId: string; cwd: string; lastReply?: string }): Promise<Goal> {
    const text = a.text.trim();
    if (!text) throw new Error("목표를 적어 주세요");
    const before = await this.active(a.workspaceId, a.chatId);
    if (before && MOVING.has(before.status)) throw new Error("이 채팅에는 이미 진행 중인 목표가 있습니다");
    if (before) await this.stop(before.id);
    const at = this.now();
    const goal: Goal = {
      id: randomUUID(),
      workspaceId: a.workspaceId,
      chatId: a.chatId,
      cwd: a.cwd,
      text,
      autonomy: a.autonomy ?? "ask-user",
      model: a.model || "sonnet",
      step: 0,
      maxSteps: a.maxSteps && a.maxSteps > 0 ? Math.floor(a.maxSteps) : 30,
      costUsd: 0,
      ...(a.maxUsd && a.maxUsd > 0 ? { maxUsd: a.maxUsd } : {}),
      status: "deciding",
      log: [],
      createdAt: at,
      updatedAt: at,
    };
    const run = this.run(goal.id);
    run.lastReply = a.lastReply ?? "";
    await this.save(goal);
    void this.drive(goal, run.gen);
    return goal;
  }

  async pause(id: string, reason: string): Promise<void> {
    const goal = await this.get(id);
    if (FINISHED.has(goal.status)) return;
    this.run(id).gen++;
    goal.status = "paused";
    goal.pauseReason = reason;
    await this.save(goal);
  }

  async stop(id: string): Promise<void> {
    const goal = await this.get(id);
    if (FINISHED.has(goal.status)) return;
    this.run(id).gen++;
    goal.status = "stopped";
    goal.question = undefined;
    await this.save(goal);
  }

  async resume(id: string): Promise<void> {
    const goal = await this.get(id);
    if (goal.status !== "paused") return;
    const run = this.run(id);
    run.errors = 0;
    goal.status = "deciding";
    goal.pauseReason = undefined;
    goal.question = undefined;
    await this.save(goal);
    void this.drive(goal, ++run.gen);
  }

  async reply(id: string, text: string): Promise<void> {
    const goal = await this.get(id);
    if (goal.status !== "waiting-user" || !goal.question) return;
    const run = this.run(id);
    run.userNotes.push(`질문: ${goal.question}\n답: ${text}`);
    goal.question = undefined;
    goal.status = "deciding";
    await this.save(goal);
    void this.drive(goal, ++run.gen);
  }

  async intervene(workspaceId: string, chatId: string, text: string): Promise<void> {
    const goal = await this.active(workspaceId, chatId);
    if (!goal) return;
    this.run(goal.id).userNotes.push(text);
    if (goal.status !== "paused") await this.pause(goal.id, "사용자 개입");
  }

  /** 사용자가 직접 돌린 턴의 답도 다음 판단에 보이게 한다. */
  async observed(workspaceId: string, chatId: string, reply: string): Promise<void> {
    const goal = await this.active(workspaceId, chatId);
    if (goal && reply) this.run(goal.id).lastReply = reply;
  }

  /** 그 채팅의 목표가 돌고 있으면 일시정지한다. */
  async halt(workspaceId: string, chatId: string, reason: string): Promise<void> {
    const goal = await this.active(workspaceId, chatId);
    if (goal && MOVING.has(goal.status)) await this.pause(goal.id, reason);
  }

  /** 목표를 찾는다. 없으면 throw. */
  find(id: string): Promise<Goal> {
    return this.get(id);
  }

  async chatClosed(workspaceId: string, chatId: string): Promise<void> {
    const goal = await this.active(workspaceId, chatId);
    if (goal) await this.stop(goal.id);
  }

  /** 이 실행기가 돌리던 목표를 모두 멈춘다. */
  async closeAll(reason: string): Promise<void> {
    for (const goal of await this.store.all()) if (this.runs.has(goal.id) && MOVING.has(goal.status)) await this.pause(goal.id, reason);
  }

  /** 작업 채팅의 권한·질문 요청. null이면 사람에게 묻는다. */
  async permission(workspaceId: string, chatId: string, req: { tool: string; input?: unknown }): Promise<PermissionReply | null> {
    const goal = await this.active(workspaceId, chatId);
    if (!goal || goal.status !== "running") return null;
    const question = req.tool === "AskUserQuestion";
    if (!question && (goal.autonomy === "ask-user" || !fitsJudge(req.input))) {
      goal.status = "waiting-user";
      await this.save(goal);
      return null;
    }
    const run = this.run(goal.id);
    const gen = run.gen;
    try {
      const { decision, costUsd } = await this.judge({ goal, lastReply: run.lastReply, diffStat: await this.host.diffStat(goal.cwd), pending: req, userNotes: [] });
      goal.costUsd += costUsd;
      if (run.gen !== gen || !decision) return null;
      goal.log.push({ at: this.now(), step: goal.step, action: decision.action, note: decision.note });
      await this.save(goal);
      if (question) return decision.action === "answer" ? { allow: true, answers: decision.answers } : null;
      return decision.action === "permit" ? { allow: decision.allow } : null;
    } catch (e) {
      console.error("비서 판단 실패:", e);
      return null;
    }
  }

  /** 사람이 권한 요청에 답했다. */
  async answered(workspaceId: string, chatId: string): Promise<void> {
    const goal = await this.active(workspaceId, chatId);
    if (goal?.status !== "waiting-user" || goal.question) return;
    goal.status = "running";
    await this.save(goal);
  }

  private async drive(goal: Goal, gen: number): Promise<void> {
    const run = this.run(goal.id);
    try {
      while (run.gen === gen) {
        if (goal.step >= goal.maxSteps) return await this.pause(goal.id, "지시 상한");
        if (goal.maxUsd !== undefined && goal.costUsd >= goal.maxUsd) return await this.pause(goal.id, "비용 상한");
        goal.status = "deciding";
        await this.save(goal);
        const diffStat = await this.host.diffStat(goal.cwd);
        const userNotes = [...run.userNotes];
        const { decision, costUsd } = await this.judge({ goal, lastReply: run.lastReply, diffStat, userNotes });
        goal.costUsd += costUsd;
        if (run.gen !== gen) return;
        // 판단에 반영된 글만 비운다.
        run.userNotes.splice(0, userNotes.length);
        if (!decision || decision.action === "answer" || decision.action === "permit") return await this.pause(goal.id, "비서가 결정을 내지 못함");
        goal.log.push({ at: this.now(), step: goal.step, action: decision.action, note: decision.note });
        if (decision.action === "done") {
          goal.status = "done";
          return await this.save(goal);
        }
        if (decision.action === "ask_user") {
          goal.status = "waiting-user";
          goal.question = decision.question;
          return await this.save(goal);
        }
        goal.status = "running";
        goal.step++;
        await this.save(goal);
        if (run.gen !== gen) return;
        const turn = await this.host.instruct(goal, decision.text);
        goal.costUsd += turn.costUsd ?? 0;
        if (run.gen !== gen) return await this.save(goal);
        run.lastReply = turn.reply;
        if (turn.interrupted) return await this.pause(goal.id, "사용자 중단");
        if (turn.error && turn.error !== "failed") return await this.pause(goal.id, turn.error === "limit" ? "사용량 한도" : turn.error === "needs-login" ? "로그인 필요" : "작업 채팅 실행 거부");
        run.errors = turn.error ? run.errors + 1 : 0;
        if (run.errors >= 3) {
          goal.status = "failed";
          goal.pauseReason = "작업 턴이 3번 연속 실패";
          return await this.save(goal);
        }
      }
    } catch (e) {
      if (run.gen === gen) await this.pause(goal.id, e instanceof Error ? e.message : String(e));
    }
  }
}
