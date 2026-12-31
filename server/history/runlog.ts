// 실행 기록: 세션 jsonl에서 글과 도구 단계를 시각과 함께 뽑는다. 시각이 없는 것은 지어내지 않는다.
import { stripMentions } from "../db/mentionBlock";
import { brief, cut } from "../phone/view";
import { isPrompt } from "../harness/manager";
import type { RunStep } from "../../shared/protocol";
import { stripIntro, userText } from "./claude";

const MAX_TEXT = 2000;

type Block = { type?: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; is_error?: boolean };
type Line = {
  type?: string;
  timestamp?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  message?: { content?: unknown };
  toolUseResult?: { type?: string; filePath?: string; content?: unknown; structuredPatch?: { lines?: string[] }[] };
};

/** 파일을 바꾼 결과면 경로와 늘고 준 줄 수. */
function changed(r: Line["toolUseResult"]): Pick<RunStep, "file" | "added" | "removed"> {
  if (!r || typeof r.filePath !== "string" || !Array.isArray(r.structuredPatch)) return {};
  const lines = r.structuredPatch.flatMap((h) => h.lines ?? []);
  const created = r.type === "create" && typeof r.content === "string" ? r.content.replace(/\n$/, "").split("\n").length : 0;
  return { file: r.filePath, added: created || lines.filter((l) => l.startsWith("+")).length, removed: lines.filter((l) => l.startsWith("-")).length };
}

/** 덧붙은 줄을 이어서 먹일 수 있는 파서. 도구 입력은 자르지 않는다(승인 대기를 맞춰 보는 데 쓴다). */
export function runParser(strip = ""): { steps: RunStep[]; feed(text: string): void } {
  const steps: RunStep[] = [];
  const tools = new Map<string, RunStep>();
  const line = (raw: string) => {
    let l: Line;
    try {
      l = JSON.parse(raw) as Line;
    } catch {
      return; // 깨졌거나 쓰는 중이라 잘린 줄
    }
    if (!l || l.isMeta || l.isSidechain || l.isCompactSummary || (l.type !== "user" && l.type !== "assistant")) return;
    const content = l.message?.content;
    const blocks = (Array.isArray(content) ? content : []) as Block[];
    const time = Date.parse(l.timestamp ?? "");
    const at = Number.isNaN(time) ? {} : { at: time };
    if (l.type === "user") {
      for (const b of blocks) {
        if (b?.type !== "tool_result" || !b.tool_use_id) continue;
        let step = tools.get(b.tool_use_id);
        if (!step) {
          step = { kind: "tool", id: b.tool_use_id, name: "", orphan: true };
          tools.set(b.tool_use_id, step);
          steps.push(step);
        }
        if (!Number.isNaN(time)) step.end = time;
        step.done = true;
        if (b.is_error) step.failed = true;
        else Object.assign(step, changed(l.toolUseResult));
      }
      if (!isPrompt(content)) return;
      const said = stripMentions(stripIntro(userText(content), strip));
      steps.push({ kind: "user", text: cut(said.trim() ? said : "(사진)", MAX_TEXT), ...at });
      return;
    }
    if (typeof content === "string" && content.trim()) steps.push({ kind: "text", text: cut(content, MAX_TEXT), ...at });
    for (const b of blocks) {
      if (b?.type === "text" && b.text?.trim()) steps.push({ kind: "text", text: cut(b.text, MAX_TEXT), ...at });
      else if (b?.type === "tool_use" && b.id && !tools.has(b.id)) {
        const step: RunStep = { kind: "tool", id: b.id, name: b.name ?? "", input: b.input, ...at };
        tools.set(b.id, step);
        steps.push(step);
      }
    }
  };
  return { steps, feed: (text) => text.split("\n").forEach(line) };
}

export function parseRunLog(text: string, strip = ""): RunStep[] {
  const parser = runParser(strip);
  parser.feed(text);
  return parser.steps;
}

/** 승인·질문 카드를 띄우고 답받은 시각. input은 JSON 글. */
export interface Wait {
  tool: string;
  input: string;
  at: number;
  end?: number;
}

/** knownSince 뒤의 단계는 카드를 가온이 봤으므로 대기를 안다. 그다음 입력을 줄인다. */
export function finishSteps(steps: RunStep[], waits: Wait[] = [], knownSince?: number): RunStep[] {
  const left = [...waits];
  return steps.map((s) => {
    if (s.kind !== "tool") return s;
    const { input, ...rest } = s;
    const out: RunStep = { ...rest, ...(input === undefined ? {} : { input: brief(input) }) };
    if (s.at === undefined || knownSince === undefined || s.at < knownSince) return out;
    out.waitKnown = true;
    const json = JSON.stringify(input);
    const i = left.findIndex((w) => w.tool === s.name && w.input === json && w.at >= s.at! - 2000 && (s.end === undefined || w.at <= s.end));
    if (i >= 0) {
      const [w] = left.splice(i, 1);
      out.wait = { at: w!.at, ...(w!.end === undefined ? {} : { end: w!.end }) };
    }
    return out;
  });
}
