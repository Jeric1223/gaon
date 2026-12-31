// 작업 보드: 모든 프로젝트의 목표·분업을 카드로 모은다. 합친 기록이 남는 것(비서 목표·분업 하위 작업)만 "검토"에 둔다.
import { stat } from "node:fs/promises";
import path from "node:path";
import type { BoardCard, BoardColumn, BoardPr, ChiefState, Goal, Project, Squad, SquadTask } from "../shared/protocol";
import { oneLine } from "./chief/projects";
import { lookupPr, type PullRequest } from "./git/pr";

export interface BoardSources {
  goals: Goal[];
  squads: Squad[];
  /** 비서가 시작해 끝난 worktree 목표(비교·합치기 대상). */
  compares: NonNullable<ChiefState["compares"]>;
  projects: Project[];
  pr?: (cwd: string) => BoardPr | undefined;
}

const exists = (dir: string) => stat(dir).then((s) => s.isDirectory(), () => false);

function columnOf(g: Goal, task: SquadTask | undefined, compare: BoardSources["compares"][string] | undefined): BoardColumn {
  if (g.status === "scheduled") return "scheduled";
  if (g.status === "running" || g.status === "deciding") return "running";
  if (g.status === "waiting-user" || g.status === "paused") return "waiting";
  if (g.status === "done" && ((task && !task.merged) || (compare && !compare.merged))) return "review";
  return "done";
}

function doing(g: Goal): string | undefined {
  const run = g.relay?.runs.at(-1);
  if (g.status === "waiting-user") return g.question ?? "권한 확인 대기";
  if (g.status === "paused" || g.status === "stopped" || g.status === "failed") return g.pauseReason ?? g.log.at(-1)?.note;
  if (run && (g.status === "running" || g.status === "deciding")) return `${g.relay!.stages[run.stage]!.name}${run.line ? `: ${run.line}` : ""}`;
  return g.log.at(-1)?.note;
}

export async function boardCards({ goals, squads, compares, projects, pr }: BoardSources): Promise<BoardCard[]> {
  const known = new Map<string, Promise<boolean>>();
  const there = (dir: string) => known.get(dir) ?? known.set(dir, exists(dir)).get(dir)!;
  const name = (dir: string) => projects.find((p) => p.path === dir)?.name ?? path.basename(dir);
  const tasks = new Map(squads.flatMap((s) => s.tasks.flatMap((t) => (t.goalId ? [[t.goalId, { squad: s, task: t }] as const] : []))));
  const cards: BoardCard[] = [];
  for (const g of goals) {
    const own = tasks.get(g.id);
    const compare = compares[g.id];
    const column = columnOf(g, own?.task, compare);
    const missing = !(await there(g.workspaceId));
    const dir = g.workDir ?? g.cwd;
    // 프로젝트 폴더의 지금 가지 PR은 끝난 목표와 상관없을 수 있어, 거기서는 일이 남은 카드에만 묻는다.
    const ask = !missing && (dir !== g.workspaceId || column === "running" || column === "waiting") && (await there(dir));
    const found = ask ? pr?.(dir) : undefined;
    const note = doing(g);
    cards.push({
      id: g.id,
      goalId: g.id,
      column,
      workspaceId: g.workspaceId,
      chatId: g.chatId,
      project: name(g.workspaceId),
      title: oneLine(own ? `${own.task.name} · ${g.text}` : g.text),
      ...(note ? { doing: oneLine(note) } : {}),
      costUsd: g.costUsd,
      ...(g.costUnknown ? { costUnknown: true as const } : {}),
      createdAt: g.createdAt,
      updatedAt: g.updatedAt,
      ...(missing ? { missing: true as const } : {}),
      ...(found ? { pr: found } : {}),
      ...(column !== "review" ? {} : own ? { review: { kind: "squad" as const, squadId: own.squad.id, task: own.task } } : { review: { kind: "chief" as const, target: compare!.target } }),
    });
  }
  // 하위 작업 카드로 보이지 않는 분업(나누는 중·승인 대기·종합 판단, 시작 전에 멈춘 것).
  for (const s of squads) {
    const started = s.tasks.some((t) => t.goalId && goals.some((g) => g.id === t.goalId));
    const column: BoardColumn | undefined =
      s.status === "planning" || s.status === "judging" ? "running" : s.status === "awaiting-approval" ? "waiting" : started ? undefined : s.status === "paused" ? "waiting" : s.status === "running" ? "running" : "done";
    if (!column) continue;
    cards.push({
      id: s.id,
      column,
      workspaceId: s.workspaceId,
      project: name(s.workspaceId),
      title: oneLine(`분업 · ${s.text}`),
      doing: oneLine(s.pauseReason ?? { planning: "하위 작업으로 나누는 중", "awaiting-approval": "시작 승인 대기", judging: "결과 종합 중" }[s.status as string] ?? ""),
      costUsd: s.costUsd,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      ...((await there(s.workspaceId)) ? {} : { missing: true as const }),
    });
  }
  return cards;
}

const summary = ({ number, url, checks }: PullRequest): BoardPr => {
  const ci = checks.some((c) => c.state === "fail") ? "fail" : checks.some((c) => c.state === "pending") ? "pending" : checks.length ? "pass" : undefined;
  return { number, url, ...(ci ? { ci } : {}) };
};

/** 폴더의 지금 가지 PR. 부른 때에는 아는 것만 돌려주고 뒤에서 채운다. 동시에 max개까지, ttl 동안 기억한다. */
export class PrCache {
  private got = new Map<string, { at: number; pr?: BoardPr }>();
  private wanted = new Set<string>();
  private queue: string[] = [];
  private active = 0;

  constructor(
    private lookup: (cwd: string) => Promise<{ pr: PullRequest | null }> = lookupPr,
    private now: () => number = Date.now,
    private ttl = 60_000,
    private max = 3,
  ) {}

  peek(cwd: string): BoardPr | undefined {
    const hit = this.got.get(cwd);
    if ((!hit || this.now() - hit.at >= this.ttl) && !this.wanted.has(cwd)) {
      this.wanted.add(cwd);
      this.queue.push(cwd);
      this.pump();
    }
    return hit?.pr;
  }

  private pump(): void {
    while (this.active < this.max && this.queue.length) {
      const cwd = this.queue.shift()!;
      this.active++;
      void this.lookup(cwd)
        .then(({ pr }) => (pr ? summary(pr) : undefined), () => undefined)
        .then((pr) => {
          this.got.set(cwd, { at: this.now(), ...(pr ? { pr } : {}) });
          this.wanted.delete(cwd);
          this.active--;
          this.pump();
        });
    }
  }
}
