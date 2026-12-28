import { randomUUID } from "node:crypto";
import { LimitError } from "../chief/limits";
import { serial } from "../chief/jsonFile";
import type { Goal, Squad, SquadOptions, SquadTask, UsageLimits } from "../../shared/protocol";
import { isWorktreeName } from "../git/worktree";
import { LIMIT_REASON, realClock, waitForReset, type Clock } from "./limitResume";
import type { SquadStore } from "./store";

/** 동시에 도는 하위 작업 상한. 저장된 값이나 요청이 더 커도 이 값으로 자른다. */
export const MAX_PARALLEL = 3;
export const MAX_TASKS = 8;
const MAX_VERIFY = 4000;

export type Planner = (i: { text: string; cwd: string }) => Promise<{ tasks?: { name: string; text: string }[]; costUsd: number; costUnknown?: boolean }>;

export interface SquadResult {
  task: SquadTask;
  goal?: Goal;
  diffStat: string;
}
export type Synth = (i: { squad: Squad; results: SquadResult[]; cwd: string }) => Promise<{ verdict?: { achieved: boolean; summary: string }; costUsd: number; costUnknown?: boolean }>;

/** worktree 준비에 실패해 채팅을 열지 못했다. 고치고 이어 갈 수 있어 작업을 실패가 아니라 일시정지로 둔다. */
export class SetupFailed extends Error {}

/** 분업이 바깥에 시키는 일. Connection이 구현한다. */
export interface SquadHost {
  /** 하위 작업의 worktree 채팅을 연다. 이미 있으면 그 worktree를 이어 쓴다. */
  openTask(squad: Squad, task: SquadTask): Promise<{ chatId: string; cwd: string }>;
  startGoal(squad: Squad, task: SquadTask, at: { chatId: string; cwd: string }, maxUsd?: number): Promise<Goal>;
  /** 채팅이 닫혀 있으면 그 작업의 worktree로 다시 열고 재개한다. */
  resumeGoal(goal: Goal, task: SquadTask): Promise<void>;
  pauseGoal(goalId: string): Promise<void>;
  stopGoal(goalId: string): Promise<void>;
  goal(goalId: string): Promise<Goal | undefined>;
  /** 이미 있는 가온 worktree 이름. */
  takenNames(workspaceId: string): Promise<string[]>;
  /** 남아 있는 gaon/<이름> 가지의 이름들. */
  takenBranches?(workspaceId: string): Promise<string[]>;
  /** 하위 작업의 채팅을 여는 중(worktree 준비)이면 취소한다. */
  cancelOpen?(squad: Squad, task: SquadTask): void;
  diffStat(cwd: string): Promise<string>;
  changed(squad: Squad): void;
  /** 하루 상한의 남은 금액으로 amount(비용 상한)를 쓸 수 있는지. 못 쓰면 던진다. */
  checkBudget?(amount?: number): Promise<void>;
  /** 지금 하위 작업의 목표를 시작할 수 있는지. 못 하면 던진다. ahead는 먼저 채팅을 여는 중인 작업. */
  checkStart?(squad: Squad, maxUsd: number | undefined, ahead: SquadTask[]): Promise<void>;
  /** 플래너·종합 판단이 쓴 비용. 하루 장부에 더한다. */
  spent?(usd: number): void;
  /** 플래너·종합 판단의 금액을 모를 때. */
  spentUnknown?(squadId: string, maxUsd?: number): void;
  /** 종합 판단이 한도에 걸렸을 때 볼 Claude 사용량. 없으면 자동으로 재개하지 않는다. */
  usage?(): Promise<UsageLimits | null>;
}

const FINISHED = new Set<SquadTask["status"]>(["done", "failed", "stopped"]);
const finished = (t: SquadTask) => FINISHED.has(t.status);
/** done·failed·stopped만 슬롯을 비운다. 일시정지도 차지해야 재개했을 때 상한을 넘지 않는다. */
const occupied = (s: Squad) => s.tasks.filter((t) => t.status === "running" || t.status === "paused").length;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 플래너가 준 이름을 worktree 이름 규칙(영소문자·숫자·하이픈)에 맞추고 겹치지 않게 한다. */
function slugs(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, i) => {
    const base =
      raw
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 36) || `task-${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    return name;
  });
}

const status = (g: Goal["status"]): SquadTask["status"] => (g === "done" || g === "failed" || g === "stopped" ? g : g === "paused" ? "paused" : "running");

/** 하위 작업 하나의 비용 상한: 전체에서 나누는 데 쓴 비용을 뺀 뒤 나눈다. */
const share = (s: Squad) => (s.maxUsd ? Math.floor(((s.maxUsd - s.costUsd) / s.tasks.length) * 10_000) / 10_000 : undefined);

export class SquadRunner {
  /** 채팅을 여는 중인 작업. 아직 목표가 없어도 상한에서 자리를 차지한다. */
  private opening = new Set<SquadTask>();
  private admitting = serial();
  /** 한도가 풀리기를 기다리는 분업의 취소. */
  private waiting = new Map<string, () => void>();
  constructor(
    private store: SquadStore,
    private planner: Planner,
    private synth: Synth,
    private host: SquadHost,
    private now: () => number = Date.now,
    private clock: Clock = realClock,
  ) {}

  private unwait(s: Squad): void {
    this.waiting.get(s.id)?.();
    this.waiting.delete(s.id);
    delete s.resumeAt;
  }

  /** 종합 판단이 한도에 걸렸다. 풀리면 다시 판단한다. */
  private waitReset(s: Squad): void {
    const usage = this.host.usage?.bind(this.host);
    if (!usage) return;
    const cancel: () => void = waitForReset({
      clock: this.clock,
      lookup: usage,
      scheduled: async (at) => {
        if (this.waiting.get(s.id) !== cancel || s.status !== "paused") return;
        s.resumeAt = at;
        await this.save(s);
      },
      fire: async () => {
        const now = await this.get(s.id);
        if (this.waiting.get(s.id) === cancel && now.status === "paused" && now.resumeAt !== undefined) await this.resume(s.id);
      },
    });
    this.waiting.set(s.id, cancel);
  }

  /** 앱이 끊기면 자동 재개 예약을 지운다. */
  async closeAll(): Promise<void> {
    const ids = [...this.waiting.keys()];
    for (const s of await this.store.all()) {
      if (!ids.includes(s.id)) continue;
      this.unwait(s);
      await this.save(s);
    }
  }

  private async save(s: Squad): Promise<void> {
    s.updatedAt = this.now();
    this.host.changed(structuredClone(s));
    await this.store.put(s);
  }

  private async get(id: string): Promise<Squad> {
    const s = (await this.store.all()).find((x) => x.id === id);
    if (!s) throw new Error("없는 분업입니다");
    return s;
  }

  async list(workspaceId: string): Promise<Squad[]> {
    return (await this.store.all()).filter((s) => s.workspaceId === workspaceId);
  }

  /** 플래너로 하위 작업 목록을 만든다. 실행은 approve 뒤에만 한다. */
  async plan(a: { workspaceId: string; cwd: string; text: string; maxUsd?: number }): Promise<Squad> {
    const text = a.text.trim();
    if (!text) throw new Error("목표를 적어 주세요");
    // 나누는 것도 비용이 든다. 시작할 수 없는 상한이면 나누기 전에 알린다.
    await this.host.checkBudget?.(a.maxUsd && a.maxUsd > 0 ? a.maxUsd : undefined);
    const at = this.now();
    const s: Squad = { id: randomUUID(), workspaceId: a.workspaceId, text, tasks: [], maxParallel: MAX_PARALLEL, ...(a.maxUsd && a.maxUsd > 0 ? { maxUsd: a.maxUsd } : {}), costUsd: 0, status: "planning", createdAt: at, updatedAt: at };
    await this.save(s);
    void (async () => {
      try {
        const { tasks, costUsd, costUnknown } = await this.planner({ text, cwd: a.cwd });
        s.costUsd += costUsd;
        this.host.spent?.(costUsd);
        if (costUnknown) this.host.spentUnknown?.(s.id, s.maxUsd);
        const list = (tasks ?? []).filter((t) => t.text.trim()).slice(0, MAX_TASKS);
        if (!list.length) {
          s.status = "failed";
          s.pauseReason = "하위 작업을 만들지 못했습니다";
        } else {
          const names = slugs(list.map((t) => t.name));
          s.tasks = list.map((t, i) => ({ id: randomUUID(), name: names[i]!, text: t.text.trim(), status: "queued" }));
          s.status = "awaiting-approval";
        }
      } catch (e) {
        this.spentOnError(s, e);
        s.status = "failed";
        s.pauseReason = message(e);
      }
      await this.save(s);
    })();
    return structuredClone(s);
  }

  /** 사용자가 고친 목록으로 시작한다. */
  async approve(id: string, tasks: { name: string; text: string }[], options: SquadOptions & { maxUsd?: number | null } = {}): Promise<void> {
    const s = await this.get(id);
    if (s.status !== "awaiting-approval") throw new Error("승인할 수 있는 상태가 아닙니다");
    if (!tasks.length || tasks.length > MAX_TASKS) throw new Error(`하위 작업은 1~${MAX_TASKS}개여야 합니다`);
    const taken = new Set(await this.host.takenNames(s.workspaceId));
    const branches = new Set((await this.host.takenBranches?.(s.workspaceId)) ?? []);
    const seen = new Set<string>();
    for (const t of tasks) {
      if (!isWorktreeName(t.name)) throw new Error(`이름은 영소문자·숫자·하이픈만 쓸 수 있습니다: ${t.name}`);
      if (seen.has(t.name)) throw new Error(`이름이 겹칩니다: ${t.name}`);
      if (taken.has(t.name)) throw new Error(`이미 있는 worktree 이름입니다: ${t.name}`);
      // 옛 가지를 이어 쓰면 옛 커밋이 섞인다. 가지는 지우지 않는다.
      if (branches.has(t.name)) throw new Error(`남아 있는 가지 gaon/${t.name}와 겹칩니다. 다른 이름을 써 주세요(가지는 지우지 않습니다)`);
      if (!t.text.trim()) throw new Error(`내용이 비었습니다: ${t.name}`);
      seen.add(t.name);
    }
    // 웹소켓 값이라 확인하고 쓴다. verify는 맥에서 그대로 실행된다.
    const { autonomy = "ask-user", verify = "" } = options;
    if (autonomy !== "ask-user" && autonomy !== "auto") throw new Error("권한 방식이 올바르지 않습니다");
    if (typeof verify !== "string" || verify.length > MAX_VERIFY || verify.includes("\0")) throw new Error(`완료 검사 명령은 ${MAX_VERIFY}자까지의 글이어야 합니다`);
    // 승인 화면에서 고친 상한. 안 보내면 그대로, null이면 상한 없음.
    const { maxUsd = s.maxUsd } = options;
    if (maxUsd !== undefined && maxUsd !== null && !(typeof maxUsd === "number" && maxUsd > 0 && maxUsd <= 10_000)) throw new Error("비용 상한은 0보다 크고 $10000 이하여야 합니다");
    const next: Squad = { ...s, maxUsd: maxUsd ?? undefined, tasks: tasks.map((t) => ({ id: randomUUID(), name: t.name, text: t.text.trim(), status: "queued" })) };
    const per = share(next);
    // 0 이하의 몫은 상한 없는 목표가 된다.
    if (per !== undefined && per <= 0) throw new LimitError(`나누는 데 $${next.costUsd.toFixed(2)}를 써서 비용 상한이 남지 않았습니다. 비용 상한을 올려 주세요`);
    // 막히면 아무것도 바꾸지 않는다: worktree와 채팅을 만들지 않고 승인 대기로 남는다.
    await this.host.checkBudget?.(next.maxUsd === undefined ? undefined : next.maxUsd - next.costUsd);
    await this.host.checkStart?.(next, per, []);
    s.maxUsd = next.maxUsd;
    s.autonomy = autonomy;
    s.verify = verify.trim() || undefined;
    s.tasks = next.tasks;
    s.status = "running";
    await this.save(s);
    await this.pump(s);
  }

  /** 비교·합치기 대상. 분업이 끝난 뒤에만 된다. */
  async finishedTask(id: string, taskId: string): Promise<{ squad: Squad; task: SquadTask }> {
    const squad = await this.get(id);
    const task = squad.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error("없는 하위 작업입니다");
    if (!["done", "partial", "stopped", "failed"].includes(squad.status)) throw new Error("분업이 끝난 뒤에 비교하고 합칠 수 있습니다");
    return { squad, task };
  }

  async markMerged(id: string, taskId: string, merged: NonNullable<SquadTask["merged"]>): Promise<void> {
    const { squad, task } = await this.finishedTask(id, taskId);
    task.merged = merged;
    await this.save(squad);
  }

  async pause(id: string): Promise<void> {
    const s = await this.get(id);
    const waiting = s.status === "paused" && (s.resumeAt !== undefined || this.waiting.has(s.id));
    if (s.status !== "running" && !waiting) return;
    this.unwait(s);
    s.status = "paused";
    s.pauseReason = "일시정지";
    await this.save(s);
    for (const t of s.tasks) {
      if (!t.goalId) continue;
      if (t.status === "running") await this.host.pauseGoal(t.goalId);
      else if (t.status === "paused") {
        // 한도로 멈춘 작업은 다시 멈춰 자동 재개를 끈다.
        const goal = await this.host.goal(t.goalId);
        if (goal?.status === "paused" && (goal.pauseReason === LIMIT_REASON || goal.resumeAt !== undefined)) await this.host.pauseGoal(t.goalId);
      }
    }
  }

  async resume(id: string): Promise<void> {
    const s = await this.get(id);
    const stuck = s.status === "running" && s.tasks.some((t) => t.status === "paused");
    if (s.status !== "paused" && !stuck) return;
    this.unwait(s);
    s.status = "running";
    s.pauseReason = undefined;
    await this.save(s);
    for (const t of s.tasks) {
      if (t.status !== "paused") continue;
      // 시작하던 중에 끊겨 목표가 없으면 처음부터 다시 시작한다.
      const goal = t.goalId ? await this.host.goal(t.goalId) : undefined;
      if (!goal) {
        t.status = "queued";
        continue;
      }
      if (goal.status !== "paused") {
        t.status = status(goal.status);
        continue;
      }
      try {
        await this.host.resumeGoal(goal, t);
        t.error = undefined;
      } catch (e) {
        t.error = message(e);
      }
    }
    await this.save(s);
    await this.pump(s);
  }

  async stop(id: string): Promise<void> {
    const s = await this.get(id);
    if (s.status === "done" || s.status === "partial" || s.status === "stopped" || s.status === "failed") return;
    this.unwait(s);
    s.status = "stopped";
    for (const t of s.tasks) {
      if (finished(t)) continue;
      this.host.cancelOpen?.(s, t);
      if (t.goalId) await this.host.stopGoal(t.goalId).catch(() => {});
      t.status = "stopped";
    }
    await this.save(s);
  }

  /** 하위 목표의 상태가 바뀌었다(GoalHost.changed에서 부른다). */
  async goalChanged(goal: Goal): Promise<void> {
    const s = (await this.store.all()).find((x) => x.workspaceId === goal.workspaceId && x.tasks.some((t) => t.goalId === goal.id));
    const t = s?.tasks.find((x) => x.goalId === goal.id);
    if (!s || !t || finished(t)) return;
    const next = status(goal.status);
    if (next === t.status) return;
    t.status = next;
    await this.save(s);
    if (finished(t)) await this.pump(s);
  }

  /** 실패한 판단이 이미 쓴 비용. */
  private spentOnError(s: Squad, e: unknown): void {
    const usd = (e as { costUsd?: number } | null)?.costUsd ?? 0;
    s.costUsd += usd;
    this.host.spent?.(usd);
    if ((e as { costUnknown?: boolean } | null)?.costUnknown) this.host.spentUnknown?.(s.id, s.maxUsd);
  }

  /** 빈 슬롯만큼 대기 작업을 시작하고, 모두 끝났으면 종합 판단을 한다. */
  private async pump(s: Squad): Promise<void> {
    if (s.status !== "running") return;
    const limit = Math.min(s.maxParallel, MAX_PARALLEL);
    for (const t of s.tasks) {
      if (occupied(s) >= limit) break;
      if (t.status !== "queued") continue;
      // await 전에 표시해야 동시에 불린 pump가 같은 슬롯을 다시 쓰지 않는다.
      t.status = "running";
      void this.launch(s, t);
    }
    await this.save(s);
    if (s.tasks.every(finished)) await this.conclude(s);
  }

  private async launch(s: Squad, t: SquadTask): Promise<void> {
    try {
      const maxUsd = share(s);
      // worktree를 만들기 전에 본다. 시작할 때 GoalRunner가 다시 확인한다.
      await this.admitting(async () => {
        if (maxUsd !== undefined && maxUsd <= 0) throw new LimitError("비용 상한이 남지 않았습니다");
        await this.host.checkStart?.(s, maxUsd, [...this.opening].filter((x) => x !== t));
        this.opening.add(t);
      });
      const at = await this.host.openTask(s, t);
      t.chatId = at.chatId;
      // 채팅을 여는 사이 중단·일시정지됐으면 시작하지 않는다. 목표 없이 일시정지된 작업은 재개 때 처음부터 시작한다.
      if (s.status === "paused" && t.status === "running") t.status = "paused";
      if (t.status === "running") {
        const goal = await this.host.startGoal(s, { ...t, text: `${t.text}\n\n(전체 목표: ${s.text}\n이 작업은 그 일부이고, 다른 작업은 다른 worktree에서 동시에 진행됩니다. 이 작업 범위만 하세요.)` }, at, maxUsd);
        t.goalId = goal.id;
        // 시작하는 사이 중단·일시정지됐으면 막 시작한 목표도 멈춘다. pause·stop은 goalId가 없던 이 작업을 건너뛰었다.
        if (finished(t)) await this.host.stopGoal(goal.id);
        else if (s.status === "paused") {
          await this.host.pauseGoal(goal.id);
          t.status = "paused";
        } else {
          // 시작하는 사이에 이미 끝났을 수 있다.
          const now = await this.host.goal(goal.id);
          if (now && !finished(t)) t.status = status(now.status);
        }
      }
    } catch (e) {
      // 여는 사이 중단된 작업은 중단으로 남긴다.
      if (!finished(t)) {
        // 상한에 막힌 작업은 나중에 재개할 수 있게 둔다.
        t.status = e instanceof SetupFailed || e instanceof LimitError ? "paused" : "failed";
        t.error = e instanceof LimitError ? `${message(e)}. 해결한 뒤 재개를 누르세요` : message(e);
      }
    } finally {
      this.opening.delete(t);
    }
    await this.save(s);
    if (finished(t)) await this.pump(s);
  }

  private async conclude(s: Squad): Promise<void> {
    if (s.status !== "running") return;
    s.status = "judging";
    await this.save(s);
    try {
      const results: SquadResult[] = [];
      for (const task of s.tasks) {
        const goal = task.goalId ? await this.host.goal(task.goalId) : undefined;
        results.push({ task, goal, diffStat: goal ? await this.host.diffStat(goal.cwd).catch(() => "") : "" });
      }
      const { verdict, costUsd, costUnknown } = await this.synth({ squad: s, results, cwd: s.workspaceId });
      s.costUsd += costUsd;
      this.host.spent?.(costUsd);
      if (costUnknown) this.host.spentUnknown?.(s.id, s.maxUsd);
      if (!verdict) {
        s.status = "paused";
        s.pauseReason = "종합 판단이 결정을 내지 못함";
      } else {
        s.verdict = verdict.summary;
        s.status = verdict.achieved && s.tasks.every((t) => t.status === "done") ? "done" : "partial";
      }
    } catch (e) {
      this.spentOnError(s, e);
      s.status = "paused";
      s.pauseReason = message(e);
      if (s.pauseReason === LIMIT_REASON) this.waitReset(s);
    }
    await this.save(s);
  }
}
