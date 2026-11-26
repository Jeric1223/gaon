import path from "node:path";
import type { SourceData } from "../../shared/protocol";
import { csvRows } from "../status";
import type { Workspace } from "../workspace/workspace";

export type { SourceData };

const cells = (line: string) =>
  line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** `## 제목` 아래 첫 md 표. 다음 제목이 나오면 거기서 멈춘다. */
function tableUnder(text: string, heading: string): Record<string, string>[] | null {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#{1,6}\s+/, "").trim() === heading);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,6}\s/.test(l));
  const body = end < 0 ? rest : rest.slice(0, end);
  const head = body.findIndex((l) => l.trim().startsWith("|"));
  if (head < 0 || !/^\s*\|?\s*:?-+/.test(body[head + 1] ?? "")) return null;
  const cols = cells(body[head]!);
  const rows: Record<string, string>[] = [];
  for (const l of body.slice(head + 2)) {
    if (!l.trim().startsWith("|")) break;
    const v = cells(l);
    rows.push(Object.fromEntries(cols.map((c, i) => [c, v[i] ?? ""])));
  }
  return rows;
}

/** 위젯 데이터 소스를 읽는다. 파일이 없으면 null, 워크스페이스 밖이면 throw. */
export async function readSource(ws: Workspace, source: string): Promise<SourceData | null> {
  const [file, heading] = source.split("#", 2) as [string, string | undefined];
  let text: string;
  try {
    text = await ws.readFile(file);
  } catch (e) {
    if ((e as Error).message.startsWith("워크스페이스 밖")) throw e;
    return null;
  }
  const ext = path.extname(file).toLowerCase();
  if (ext === ".csv") return { kind: "csv", rows: csvRows(text) };
  if (ext === ".json") return { kind: "json", value: JSON.parse(text) };
  if (heading !== undefined) {
    const rows = tableUnder(text, heading);
    return rows ? { kind: "table", rows } : { kind: "table", rows: [], reason: `'${heading}' 아래에 표가 없습니다` };
  }
  return { kind: "md", text };
}

/** Files 위젯용 폴더 목록. 워크스페이스 밖이면 throw. */
export const listDir = (ws: Workspace, dir: string): Promise<string[]> => ws.readdir(dir);
