import path from "node:path";
import { z } from "zod";
import { networkAllows } from "../../shared/pack";

/** 팩/워크스페이스 밖을 가리키는 경로(절대 경로, ../ 탈출)를 거부한다. `#heading` 조각은 제외하고 검사. */
export function isSafeRelPath(p: string): boolean {
  const base = p.split("#")[0];
  if (base === "" || path.isAbsolute(base) || base.includes("\0")) return false;
  const norm = path.posix.normalize(base.replaceAll("\\", "/"));
  return norm !== ".." && !norm.startsWith("../") && !path.posix.isAbsolute(norm);
}

const relPath = z.string().refine(isSafeRelPath, "경로는 상대 경로여야 하며 밖으로 나갈 수 없다");

const grade = z.enum(["read", "prepare", "commit"]);

/** "5m"·"1h"·"1d" → 밀리초. 형식이 틀리면 undefined. */
export function parseEvery(every: string): number | undefined {
  const m = /^([1-9]\d*)([mhd])$/.exec(every);
  return m ? Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as "m" | "h" | "d"] : undefined;
}

const record = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/),
  tool: z.string(),
  args: z.record(z.string(), z.unknown()).optional(),
  every: z.string().refine((e) => (parseEvery(e) ?? 0) >= 5 * 60_000, "every는 5m 이상이어야 한다"),
  at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  pick: z.record(z.string(), z.string()),
});

const widget = z.discriminatedUnion("type", [
  z.object({ type: z.literal("markdown"), source: relPath }),
  z.object({ type: z.literal("table"), source: relPath, table: z.string().optional() }),
  z.object({ type: z.literal("metric"), source: relPath, key: z.string() }),
  z.object({ type: z.literal("chart"), source: relPath, x: z.string(), y: z.string() }),
  z.object({ type: z.literal("approvals") }),
  z.object({ type: z.literal("files"), dir: relPath }),
  z.object({ type: z.literal("chat") }),
  z.object({ type: z.literal("browser"), url: z.string().regex(/^https:\/\//) }),
  z.object({ type: z.literal("terminal"), count: z.number().int().min(1).max(12).optional() }),
  z.object({
    type: z.literal("custom"),
    entry: relPath,
    permissions: z.array(z.enum(["workspace.read", "tool.read", "skill.run", "chat.open"])),
    tools: z.array(z.string()).optional(),
  }),
]);

export const packSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    name: z.string().min(1),
    description: z.string().default(""),
    // 웹이 인라인 스타일에 그대로 넣는다. url() 등으로 외부 요청을 못 하게 #rrggbb만 받는다.
    theme: z.object({ accent: z.string().regex(/^#[0-9a-f]{6}$/i) }).optional(),
    onboarding: z.array(z.enum(["harness", "workspace", "secrets"])).default([]),
    secrets: z.array(z.string()).optional(),
    secretHelp: z
      .record(z.string(), z.object({ label: z.string(), hint: z.string().optional(), url: z.string().regex(/^https:\/\//).optional() }))
      .optional(),
    // 출처만 허용한다(경로·공백·세미콜론 불가). CSP 문자열에 그대로 들어가므로 지시문을 끼워 넣지 못하게 막는다.
    network: z.union([z.literal("any"), z.array(z.string().regex(/^https:\/\/(\*\.)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i))]).optional(),
    templates: z.array(relPath).optional(),
    tabs: z.array(z.object({ id: z.string().min(1), title: z.string(), columns: z.number().int().min(1).max(4).optional(), widgets: z.array(widget) })).default([]),
    summary: z.array(z.object({ label: z.string(), source: relPath, key: z.string() })).default([]),
    mcp: z
      .record(
        z.string(),
        z.object({
          command: z.string(),
          args: z.array(z.string()),
          env: z.array(z.string()).optional(),
          tools: z.record(z.string(), grade),
        }),
      )
      .optional(),
    guard: z.string().optional(),
    records: z.array(record).optional(),
  })
  .superRefine((m, ctx) => {
    const seen = new Set<string>();
    for (const t of m.tabs) {
      if (seen.has(t.id)) ctx.addIssue({ code: "custom", message: `중복 탭 id: ${t.id}` });
      seen.add(t.id);
    }
    for (const w of m.tabs.flatMap((t) => t.widgets)) {
      if (w.type === "browser" && !networkAllows(m.network, w.url)) ctx.addIssue({ code: "custom", message: `browser 위젯 ${w.url}: https이고 network에 허용된 출처여야 한다` });
    }
    const grades = Object.assign({}, ...Object.values(m.mcp ?? {}).map((s) => s.tools)) as Record<string, string>;
    for (const r of m.records ?? []) {
      if (grades[r.tool] !== "read") ctx.addIssue({ code: "custom", message: `기록 ${r.name}: read 등급 도구만 쓸 수 있다: ${r.tool}` });
      if (r.at && r.every !== "1d") ctx.addIssue({ code: "custom", message: `기록 ${r.name}: at은 every가 1d일 때만 쓸 수 있다` });
    }
  });
