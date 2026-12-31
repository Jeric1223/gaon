// 실행 기록 창의 계산: 턴 나누기, 시간 막대, 요약, 묶기와 거르기. 시각이 없는 단계는 시간에 넣지 않는다.
import type { RunSection, RunStep } from "../../shared/protocol";
import { chipSummary, toolLabel } from "./tools";

export interface Row {
  key: string;
  section: number;
  step: RunStep;
}
/** 막대의 한 칸. from·to는 턴 사이의 빈 시간을 뺀 ms. key는 누르면 갈 단계. */
export interface Segment {
  key: string;
  from: number;
  to: number;
}
type Span = [number, number];

/** 겹친 구간을 합친다. */
export function union(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
const length = (spans: Span[]) => spans.reduce((n, [a, b]) => n + b - a, 0);
/** 합친 구간 a에서 합친 구간 b와 겹치는 길이. */
const overlap = (a: Span[], b: Span[]) => a.reduce((n, [s, e]) => n + b.reduce((m, [x, y]) => m + Math.max(0, Math.min(e, y) - Math.max(s, x)), 0), 0);

export const rowsOf = (sections: RunSection[]): Row[] => sections.flatMap((s, section) => s.steps.map((step, i) => ({ key: `${section}:${i}`, section, step })));

export interface Analysis {
  total: number;
  toolMs: number;
  waitMs: number;
  restMs: number;
  tools: Segment[];
  waits: Segment[];
  rest: Segment[];
  files: number;
  added: number;
  removed: number;
  commands: number;
  failed: number;
  slowest?: { name: string; ms: number; key: string };
  /** 승인 대기를 알 수 없는 도구가 있다. */
  unknownWait: boolean;
  /** 단계마다 걸린 시간(대기 제외). 모르면 없다. */
  took: Map<string, number>;
}

/** now를 주면 도는 중이다: 마지막 턴의 끝나지 않은 도구와 대기를 now까지로 센다. */
export function analyze(rows: Row[], now?: number): Analysis {
  const turns: Row[][] = [];
  let section = -1;
  for (const r of rows) {
    if (r.section !== section || r.step.kind === "user") turns.push([]);
    section = r.section;
    turns.at(-1)!.push(r);
  }
  const a: Analysis = { total: 0, toolMs: 0, waitMs: 0, restMs: 0, tools: [], waits: [], rest: [], files: 0, added: 0, removed: 0, commands: 0, failed: 0, unknownWait: false, took: new Map() };
  const files = new Set<string>();
  turns.forEach((turn, t) => {
    const live = t === turns.length - 1 ? now : undefined;
    const tools: (Span & { key?: string })[] = [];
    const waits: Span[] = [];
    const times: number[] = [];
    for (const { key, step } of turn) {
      if (step.at !== undefined) times.push(step.at);
      if (step.end !== undefined) times.push(step.end);
      if (step.kind !== "tool") continue;
      if (step.name === "Bash") a.commands++;
      if (step.failed) a.failed++;
      if (step.file) files.add(step.file);
      a.added += step.added ?? 0;
      a.removed += step.removed ?? 0;
      if (!step.waitKnown) a.unknownWait = true;
      const waitEnd = step.wait && (step.wait.end ?? live);
      const wait: Span[] = step.wait && waitEnd !== undefined ? [[step.wait.at, waitEnd]] : [];
      waits.push(...wait);
      wait.forEach(([from, to]) => a.waits.push({ key, from, to }));
      const end = step.end ?? (step.done ? undefined : live);
      if (step.at === undefined || end === undefined) continue;
      times.push(end);
      const span = Object.assign([step.at, end] as Span, { key });
      tools.push(span);
      const took = end - step.at - overlap([span], wait);
      a.took.set(key, took);
      if (!a.slowest || took > a.slowest.ms) a.slowest = { name: toolLabel(step.name ?? ""), ms: took, key };
    }
    if (!times.length) return;
    const start = Math.min(...times);
    const end = Math.max(...times);
    const busy = union([...tools, ...waits].map(([x, y]) => [x, y]));
    const toolSpans = union(tools.map(([x, y]) => [x, y]));
    const waitSpans = union(waits.map(([x, y]) => [x, y]));
    a.toolMs += length(toolSpans) - overlap(toolSpans, waitSpans);
    a.waitMs += length(waitSpans);
    a.restMs += end - start - length(busy);
    const offset = a.total - start;
    for (const s of tools) a.tools.push({ key: s.key!, from: s[0] + offset, to: s[1] + offset });
    for (const s of a.waits) if (s.from >= start) Object.assign(s, { from: s.from + offset, to: s.to + offset });
    let from = start;
    for (const [x, y] of [...busy, [end, end] as Span]) {
      if (x > from) {
        const next = turn.find((r) => (r.step.at ?? -1) >= x) ?? turn.at(-1)!;
        a.rest.push({ key: next.key, from: from + offset, to: x + offset });
      }
      from = Math.max(from, y);
    }
    a.total += end - start;
  });
  a.files = files.size;
  return a;
}

export function duration(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}초`;
  const s = Math.round(ms / 1000);
  return s < 3600 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분`;
}

export const stepTitle = (s: RunStep) => (s.kind === "user" ? "나" : s.kind === "text" ? "답" : s.orphan ? "호출 기록 없음" : toolLabel(s.name ?? ""));
export const stepLine = (s: RunStep) => (s.kind === "tool" ? chipSummary(s.name ?? "", s.input) : (s.text ?? "").split("\n")[0]!);

export type Kind = "all" | "tool" | "text" | "failed";
export function filterRows(rows: Row[], kind: Kind, query: string): Row[] {
  const q = query.trim().toLowerCase();
  return rows.filter(({ step: s }) => {
    if (kind === "tool" && s.kind !== "tool") return false;
    if (kind === "text" && s.kind === "tool") return false;
    if (kind === "failed" && !s.failed) return false;
    return !q || `${stepTitle(s)} ${s.text ?? ""} ${s.input === undefined ? "" : JSON.stringify(s.input)}`.toLowerCase().includes(q);
  });
}

/** 같은 도구(Bash 제외)가 3번 이상 이어지면 한 묶음. */
export function groupRows(rows: Row[]): Row[][] {
  const out: Row[][] = [];
  const name = (r: Row) => (r.step.kind === "tool" && r.step.name !== "Bash" && r.step.name ? `${r.section}:${r.step.name}` : "");
  for (let i = 0; i < rows.length; ) {
    let j = i + 1;
    while (name(rows[i]!) && j < rows.length && name(rows[j]!) === name(rows[i]!)) j++;
    if (j - i >= 3) out.push(rows.slice(i, j));
    else for (const r of rows.slice(i, j)) out.push([r]);
    i = j;
  }
  return out;
}

export const copyText = (rows: Row[], took: Map<string, number>) =>
  rows
    .map(({ key, step: s }) => [s.at === undefined ? "" : `[${new Date(s.at).toLocaleTimeString("ko-KR")}]`, stepTitle(s), s.kind === "tool" ? stepLine(s) : (s.text ?? ""), took.has(key) ? `(${duration(took.get(key)!)})` : "", s.failed ? "실패" : ""].filter(Boolean).join(" "))
    .join("\n");
