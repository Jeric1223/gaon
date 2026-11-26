import path from "node:path";
import type { PackManifest } from "../shared/pack";
import type { Approval } from "./approvals/queue";
import type { Workspace } from "./workspace/workspace";

export interface StatusJson {
  summary: { label: string; value: string | null }[];
  pendingApprovals: number;
  /** 요약 소스 파일 중 가장 최근 수정 시각(ISO). 소스가 없으면 null. */
  lastCheckAt: string | null;
}

const asText = (v: unknown): string | null =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : null;

export function csvRows(text: string): Record<string, string>[] {
  const split = (line: string) => line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, ""));
  const [head, ...rows] = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (!head) return [];
  const cols = split(head);
  return rows.map((r) => Object.fromEntries(split(r).map((v, i) => [cols[i] ?? String(i), v])));
}

async function readValue(ws: Workspace, source: string, key: string): Promise<string | null> {
  const ext = path.extname(source).toLowerCase();
  const text = await ws.readFile(source);
  if (ext === ".json") {
    let cur: unknown = JSON.parse(text);
    for (const part of key.split(".")) cur = (cur as Record<string, unknown> | null)?.[part];
    return asText(cur);
  }
  if (ext === ".csv") return csvRows(text).at(-1)?.[key] ?? null;
  return null;
}

/** 팩의 summary 항목을 읽어 /status 응답을 만든다. 항목 하나가 실패해도 나머지는 채운다. */
export async function buildStatus(pack: PackManifest, ws: Workspace, approvals: Approval[]): Promise<StatusJson> {
  const mtimes: number[] = [];
  const summary = await Promise.all(
    pack.summary.map(async ({ label, source, key }) => {
      try {
        const value = await readValue(ws, source, key);
        const st = await ws.stat(source);
        if (st) mtimes.push(st.mtimeMs);
        return { label, value };
      } catch {
        return { label, value: null };
      }
    }),
  );
  return {
    summary,
    pendingApprovals: approvals.filter((a) => a.status === "pending").length,
    lastCheckAt: mtimes.length ? new Date(Math.max(...mtimes)).toISOString() : null,
  };
}
