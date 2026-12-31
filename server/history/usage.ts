// 사용량 분석: 대화 기록의 cost-state 줄에서 날짜·프로젝트·모델별 비용과 토큰을 모은다. 단가표는 쓰지 않는다.
// cost-state는 세션의 누적값이라 같은 startTime끼리(이어 연 세션·갈래 세션) 묶어 늘어난 만큼만 더한다.
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Goal, UsageRow, UsageStats, UsageTokens } from "../../shared/protocol";
import { readJson, serial, writeJson } from "../chief/jsonFile";
import { localDay } from "../chief/limits";
import { oneLine } from "../chief/projects";
import { rootOf } from "./claude";

type Spend = UsageTokens & { costUsd: number };
export interface CostState {
  start: number;
  at: number;
  total: number;
  unknown?: boolean;
  models: Record<string, Spend>;
}
/** cost-state가 없는 세션의 메시지 하나. 비용은 모르고 토큰만 센다. */
export interface MessageUse extends UsageTokens {
  id: string;
  at: number;
  model: string;
}
export interface FileUsage {
  size: number;
  mtimeMs: number;
  cwd?: string;
  /** 마지막 기록 시각. */
  last: number;
  states: CostState[];
  messages: MessageUse[];
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const parse = (line: string): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(line) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
const timeOf = (line: string) => {
  const at = Date.parse(String(parse(line)?.timestamp ?? ""));
  return Number.isNaN(at) ? undefined : at;
};

const lines = (file: string, signal?: AbortSignal) => createInterface({ input: createReadStream(file, { signal }), crlfDelay: Infinity });

/** 파일 하나를 흘려 읽는다. 대화 내용은 남기지 않고 숫자와 식별자만 돌려준다. */
export async function scanFile(file: string, size: number, mtimeMs: number, signal?: AbortSignal): Promise<FileUsage> {
  const out: FileUsage = { size, mtimeMs, last: 0, states: [], messages: [] };
  // 시각이 있는 마지막 줄 몇 개. 안쪽에만 timestamp가 있는 줄(파일 스냅샷 등)은 건너뛰려고 여러 개를 둔다.
  let recent: string[] = [];
  const lastTime = () => {
    for (let i = recent.length - 1; i >= 0; i--) {
      const at = timeOf(recent[i]!);
      if (at !== undefined) return at;
    }
    return undefined;
  };
  for await (const line of lines(file, signal)) {
    if (line.includes('"cost-state"')) {
      const o = parse(line);
      if (o?.type === "cost-state") {
        const models: Record<string, Spend> = {};
        for (const [name, m] of Object.entries((o.modelUsage ?? {}) as Record<string, Record<string, unknown>>)) {
          models[name] = { costUsd: num(m?.costUSD), input: num(m?.inputTokens), output: num(m?.outputTokens), cacheRead: num(m?.cacheReadInputTokens), cacheWrite: num(m?.cacheCreationInputTokens) };
        }
        out.states.push({ start: num(o.startTime), at: lastTime() ?? num(o.startTime), total: num(o.totalCostUSD), ...(o.hasUnknownModelCost === true ? { unknown: true } : {}), models });
        continue;
      }
    }
    if (!out.cwd && line.includes('"cwd":"')) {
      const cwd = parse(line)?.cwd;
      if (typeof cwd === "string") out.cwd = cwd;
    }
    if (line.includes('"timestamp":"')) {
      recent.push(line);
      if (recent.length > 4) recent = recent.slice(-4);
    }
  }
  out.last = lastTime() ?? out.states.at(-1)?.at ?? 0;
  // 비용 기록이 없는 세션만 한 번 더 읽어 메시지의 토큰을 센다.
  if (!out.states.length) {
    const seen = new Map<string, MessageUse>();
    for await (const line of lines(file, signal)) {
      if (!line.includes('"usage"')) continue;
      const o = parse(line) as { type?: string; timestamp?: string; message?: { id?: unknown; model?: unknown; usage?: Record<string, unknown> } } | null;
      const m = o?.message;
      if (o?.type !== "assistant" || typeof m?.id !== "string" || typeof m.model !== "string" || !m.usage) continue;
      const use = { id: m.id, at: Date.parse(o.timestamp ?? "") || out.last, model: m.model, input: num(m.usage.input_tokens), output: num(m.usage.output_tokens), cacheRead: num(m.usage.cache_read_input_tokens), cacheWrite: num(m.usage.cache_creation_input_tokens) };
      if (use.input + use.output + use.cacheRead + use.cacheWrite) seen.set(m.id, use);
    }
    out.messages = [...seen.values()];
  }
  return out;
}

const zero = (): Spend => ({ costUsd: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
const KEYS = ["costUsd", "input", "output", "cacheRead", "cacheWrite"] as const;
const add = (to: Spend, from: Partial<Spend>) => {
  for (const k of KEYS) to[k] += from[k] ?? 0;
};
const row = (name: string, s: Spend): UsageRow => ({ name, costUsd: s.costUsd, tokens: { input: s.input, output: s.output, cacheRead: s.cacheRead, cacheWrite: s.cacheWrite } });
const rows = (m: Map<string, Spend>) => [...m].map(([name, s]) => row(name, s)).sort((a, b) => b.costUsd - a.costUsd || a.name.localeCompare(b.name));
const bucket = (m: Map<string, Spend>, key: string) => m.get(key) ?? m.set(key, zero()).get(key)!;

/** 오늘까지 days일의 첫날 0시. */
export function rangeStart(days: number, now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return d.getTime();
}

export function aggregate(files: FileUsage[], days: number, now: number, projectOf: (cwd: string | undefined) => string): Omit<UsageStats, "goals"> {
  const from = rangeStart(days, now);
  const daily = new Map<string, Spend>();
  for (let i = 0; i < days; i++) {
    const d = new Date(from);
    d.setDate(d.getDate() + i);
    daily.set(localDay(d.getTime()), zero());
  }
  const projects = new Map<string, Spend>();
  const models = new Map<string, Spend>();
  const total = zero();
  const put = (at: number, project: string, spend: Spend) => {
    const day = daily.get(localDay(at));
    if (!day) return false;
    add(day, spend);
    add(bucket(projects, project), spend);
    add(total, spend);
    return true;
  };

  const groups = new Map<number, { state: CostState; project: string }[]>();
  for (const f of files) {
    for (const state of f.states) {
      const list = groups.get(state.start) ?? [];
      groups.set(state.start, list);
      list.push({ state, project: projectOf(f.cwd) });
    }
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.state.at - b.state.at || a.state.total - b.state.total);
    let seen = 0;
    const byModel = new Map<string, Spend>();
    for (const { state, project } of list) {
      // 이 묶음에서 지금까지 본 가장 큰 값보다 늘어난 만큼만 센다.
      const spend = zero();
      spend.costUsd = Math.max(0, state.total - seen);
      seen = Math.max(seen, state.total);
      const deltas: [string, Spend][] = [];
      for (const [name, now] of Object.entries(state.models)) {
        const max = bucket(byModel, name);
        const delta = zero();
        for (const k of KEYS) {
          delta[k] = Math.max(0, now[k] - max[k]);
          max[k] = Math.max(max[k], now[k]);
        }
        if (KEYS.some((k) => delta[k] > 0)) deltas.push([name, delta]);
        add(spend, { ...delta, costUsd: 0 });
      }
      if (!KEYS.some((k) => spend[k] > 0) || !put(state.at, project, spend)) continue;
      for (const [name, delta] of deltas) add(bucket(models, name), delta);
    }
  }

  const ids = new Set<string>();
  let sessions = 0;
  let unknown = 0;
  for (const f of files) {
    for (const m of f.messages) {
      if (ids.has(m.id)) continue;
      ids.add(m.id);
      const spend = { ...zero(), input: m.input, output: m.output, cacheRead: m.cacheRead, cacheWrite: m.cacheWrite };
      if (put(m.at, projectOf(f.cwd), spend)) add(bucket(models, m.model), spend);
    }
    if (f.last < from || !(f.states.length || f.messages.length)) continue;
    sessions++;
    if (!f.states.length || f.states.some((s) => s.unknown)) unknown++;
  }

  const { name: _, ...sum } = row("", total);
  return { days, ...sum, sessions, unknown, daily: [...daily].map(([day, s]) => row(day, s)), projects: rows(projects), models: rows(models) };
}

/** 기간 안에 움직인 목표 중 비용이 큰 것. */
export function topGoals(goals: Goal[], days: number, now: number): UsageStats["goals"] {
  const from = rangeStart(days, now);
  return goals
    .filter((g) => g.updatedAt >= from && g.costUsd > 0)
    .sort((a, b) => b.costUsd - a.costUsd)
    .slice(0, 10)
    .map((g) => ({ id: g.id, title: oneLine(g.text), project: g.workspaceId, costUsd: g.costUsd }));
}

/** 기록의 작업 폴더가 어느 프로젝트인지. 가온·Claude Code의 worktree는 원래 프로젝트로 모은다. */
export function projectNamer(projects: string[], worktreeRoot?: string): (cwd: string | undefined) => string {
  const inside = (dir: string, target: string) => target === dir || target.startsWith(dir + path.sep);
  const deepest = [...projects].sort((a, b) => b.length - a.length);
  const named = (name: string) => projects.find((p) => path.basename(p) === name) ?? name;
  return (cwd) => {
    if (!cwd) return "알 수 없음";
    if (worktreeRoot && inside(worktreeRoot, cwd) && cwd !== worktreeRoot) return named(path.relative(worktreeRoot, cwd).split(path.sep)[0]!);
    const at = cwd.indexOf(`${path.sep}.claude${path.sep}worktrees${path.sep}`);
    const dir = at > 0 ? cwd.slice(0, at) : cwd;
    return deepest.find((p) => inside(p, dir)) ?? dir;
  };
}

const number = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const tokens = (v: Partial<UsageTokens> | undefined) => !!v && number(v.input) && number(v.output) && number(v.cacheRead) && number(v.cacheWrite);
const valid = (f: FileUsage) =>
  !!f && number(f.size) && number(f.mtimeMs) && number(f.last) && (f.cwd === undefined || typeof f.cwd === "string") &&
  Array.isArray(f.states) && f.states.every((s) => number(s?.start) && number(s.at) && number(s.total) && !!s.models && Object.values(s.models).every((m) => tokens(m) && number(m.costUsd))) &&
  Array.isArray(f.messages) && f.messages.every((m) => typeof m?.id === "string" && typeof m.model === "string" && number(m.at) && tokens(m));

const VERSION = 1;

export interface UsageQuery {
  days: number;
  projects: string[];
  worktreeRoot?: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** 기록을 읽어 집계한다. 크기와 수정 시각이 같은 파일은 저장해 둔 결과를 쓴다. */
export class UsageReader {
  private turn = serial();

  constructor(
    private cacheFile?: string,
    private root: () => string = () => rootOf({}),
    private now: () => number = Date.now,
    private scan: typeof scanFile = scanFile,
  ) {}

  private async cached(): Promise<Map<string, FileUsage>> {
    try {
      const saved = this.cacheFile ? ((await readJson(this.cacheFile)) as { version?: number; files?: Record<string, FileUsage> } | undefined) : undefined;
      if (saved?.version !== VERSION || !saved.files) return new Map();
      const files = Object.entries(saved.files);
      return files.every(([, f]) => valid(f)) ? new Map(files) : new Map();
    } catch {
      return new Map();
    }
  }

  private async files(): Promise<string[]> {
    const root = this.root();
    const dirs = await readdir(root, { withFileTypes: true }).catch(() => []);
    const all = await Promise.all(
      dirs.filter((d) => d.isDirectory()).map(async (d) => (await readdir(path.join(root, d.name)).catch(() => [])).filter((n) => n.endsWith(".jsonl")).map((n) => path.join(root, d.name, n))),
    );
    return all.flat().sort();
  }

  /** 한 번에 하나만 읽는다. 멈추면 그때까지 읽은 것은 저장해 두고 던진다. */
  read(q: UsageQuery): Promise<Omit<UsageStats, "goals">> {
    return this.turn(async () => {
      q.signal?.throwIfAborted();
      const before = await this.cached();
      const after = new Map<string, FileUsage>();
      const list = await this.files();
      let changed = false;
      try {
        for (const [i, file] of list.entries()) {
          q.signal?.throwIfAborted();
          q.onProgress?.(i, list.length);
          const info = await stat(file).catch(() => null);
          if (!info?.isFile()) continue;
          const old = before.get(file);
          if (old && old.size === info.size && old.mtimeMs === info.mtimeMs) after.set(file, old);
          else {
            const read = await this.scan(file, info.size, info.mtimeMs, q.signal).catch((e) => {
              if (q.signal?.aborted) throw e;
              return null;
            });
            if (read) after.set(file, read);
            changed = true;
          }
        }
      } catch (e) {
        await this.save(new Map([...before, ...after]));
        throw e;
      }
      if (changed || after.size !== before.size) await this.save(after);
      return aggregate([...after.values()], q.days, this.now(), projectNamer(q.projects, q.worktreeRoot));
    });
  }

  private async save(files: Map<string, FileUsage>): Promise<void> {
    if (!this.cacheFile) return;
    await writeJson(this.cacheFile, { version: VERSION, files: Object.fromEntries(files) }).catch((e) => console.error("사용량 캐시를 저장하지 못했습니다:", e));
  }
}
