import type { ChatEvent, Goal, PhoneWorkspace, ServerMsg, TranscriptItem } from "../../shared/protocol";
import { toolInfo } from "../db/toolText";

/** 목록에 보일 도구 입력은 짧게만 보낸다. 전부는 도구 줄을 눌렀을 때(chat.tool) 보낸다. */
const BRIEF = 300;
/** 눌렀을 때 보내는 입력·결과의 상한(글자). */
export const MAX_TOOL_TEXT = 20_000;
const GOAL_LOG = 30;

export const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}\n… (${s.length - max}자 더 있음)` : s);

/** 안에 든 긴 글을 모두 자른다. 너무 깊거나 항목이 많은 것은 뺀다. */
export function brief(v: unknown, max = BRIEF, depth = 0): unknown {
  if (typeof v === "string") return cut(v, max);
  if (typeof v !== "object" || v === null) return v;
  if (depth > 5) return "…";
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => brief(x, max, depth + 1));
  return Object.fromEntries(Object.entries(v).slice(0, 50).map(([k, x]) => [k, brief(x, max, depth + 1)]));
}

function event<T extends ChatEvent | TranscriptItem>(e: T): T {
  if (e.type === "tool") {
    const { output: _, input, ...rest } = e;
    return { ...rest, ...(input === undefined ? {} : { input: brief(input) }) } as T;
  }
  if (e.type === "subtool" && e.input !== undefined) return { ...e, input: brief(e.input) };
  return e;
}

// 폰은 단계 지도를 그리지 않는다(바통·단계 기록은 싣지 않는다).
export const phoneGoal = ({ relay: _, offers: _o, ruleError: _r, ...g }: Goal): Goal => ({ ...g, text: cut(g.text, 4000), log: (g.log ?? []).slice(-GOAL_LOG).map((l) => ({ ...l, note: cut(l.note, 500) })) });

/** 폰으로 보내기 전에 줄인다: 도구 결과와 사진은 빼고, 도구 입력은 짧게 자른다. */
export function forPhone(m: ServerMsg): ServerMsg {
  if (m.type === "chat.event") return { ...m, event: event(m.event) };
  if (m.type === "chat.transcript") return { ...m, items: m.items.map(event) };
  if (m.type === "chat.user") {
    const { images, ...rest } = m;
    return images?.length ? { ...rest, imageCount: images.length } : rest;
  }
  if (m.type === "goal.update") return { ...m, goal: phoneGoal(m.goal) };
  if (m.type === "goal.list") return { ...m, goals: m.goals.map(phoneGoal) };
  return m;
}

export const snapshotForPhone = (list: PhoneWorkspace[]): PhoneWorkspace[] => list.map((w) => ({ ...w, chats: w.chats.map((c) => ({ ...c, items: c.items.map(event) })) }));

/** 맥 화면의 목록에는 도구 결과를 싣지 않는다. 펼친 것만 chat.tool로 받는다. */
export function forMac(m: ServerMsg): ServerMsg {
  const strip = <T extends ChatEvent | TranscriptItem>(e: T): T => {
    if (e.type !== "tool" || e.output === undefined) return e;
    const { output, ...rest } = e;
    const db = toolInfo(output);
    return (db ? { ...rest, db } : rest) as T;
  };
  if (m.type === "chat.event") return { ...m, event: strip(m.event) };
  if (m.type === "chat.transcript") return { ...m, items: m.items.map(strip) };
  if (m.type === "relay.item") return { ...m, item: strip(m.item) };
  if (m.type === "relay.log" && m.items) return { ...m, items: m.items.map(strip) };
  return m;
}

/** 팩 도구(게이트웨이를 거친 것)와 DB 도구. Claude는 mcp__gateway…__도구·mcp__gaon_db__도구, Codex는 gateway….도구. */
const isPack = (name: string) => /gateway|gaon_db/i.test(name);

/** 도구 줄을 눌렀을 때 보일 입력과 결과. 팩 데이터(계좌·주문 등)는 폰으로 보내지 않는다. 모르는 도구면 null. */
export function toolDetail(items: TranscriptItem[], id: string): { name: string; input?: unknown; output?: string; hidden?: true } | null {
  const mine = items.filter((i): i is Extract<ChatEvent, { type: "tool" }> => i.type === "tool" && i.id === id);
  const name = mine.find((t) => t.name)?.name;
  // 시작한 줄이 기록에서 밀려나 무슨 도구인지 모르면 결과도 보내지 않는다.
  if (!name) return null;
  const input = mine.find((t) => t.input !== undefined)?.input;
  const output = mine.filter((t) => t.output !== undefined).at(-1)?.output;
  return {
    name,
    ...(input === undefined ? {} : { input: brief(input, MAX_TOOL_TEXT) }),
    ...(isPack(name) ? { hidden: true as const } : output === undefined ? {} : { output: cut(output, MAX_TOOL_TEXT) }),
  };
}
