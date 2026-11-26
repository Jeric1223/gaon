import path from "node:path";
import { z } from "zod";

/** 팩/워크스페이스 밖을 가리키는 경로(절대 경로, ../ 탈출)를 거부한다. `#heading` 조각은 제외하고 검사. */
export function isSafeRelPath(p: string): boolean {
  const base = p.split("#")[0];
  if (base === "" || path.isAbsolute(base) || base.includes("\0")) return false;
  const norm = path.posix.normalize(base.replaceAll("\\", "/"));
  return norm !== ".." && !norm.startsWith("../") && !path.posix.isAbsolute(norm);
}

const relPath = z.string().refine(isSafeRelPath, "경로는 상대 경로여야 하며 밖으로 나갈 수 없다");

const grade = z.enum(["read", "prepare", "commit"]);

const widget = z.discriminatedUnion("type", [
  z.object({ type: z.literal("markdown"), source: relPath }),
  z.object({ type: z.literal("table"), source: relPath, table: z.string().optional() }),
  z.object({ type: z.literal("metric"), source: relPath, key: z.string() }),
  z.object({ type: z.literal("chart"), source: relPath, x: z.string(), y: z.string() }),
  z.object({ type: z.literal("approvals") }),
  z.object({ type: z.literal("files"), dir: relPath }),
  z.object({ type: z.literal("chat") }),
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
    description: z.string(),
    theme: z.object({ accent: z.string() }).optional(),
    onboarding: z.array(z.enum(["harness", "workspace", "secrets"])),
    secrets: z.array(z.string()).optional(),
    templates: z.array(relPath).optional(),
    tabs: z.array(z.object({ id: z.string().min(1), title: z.string(), widgets: z.array(widget) })),
    summary: z.array(z.object({ label: z.string(), source: relPath, key: z.string() })),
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
  })
  .superRefine((m, ctx) => {
    const seen = new Set<string>();
    for (const t of m.tabs) {
      if (seen.has(t.id)) ctx.addIssue({ code: "custom", message: `중복 탭 id: ${t.id}` });
      seen.add(t.id);
    }
  });
