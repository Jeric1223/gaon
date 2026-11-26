import { appendFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import type { PackRecord } from "../../shared/pack";
import { parseEvery } from "./schema";

/** name은 기록 이름. 같은 도구를 여러 기록이 써도 조회 간격 제한에 서로 걸리지 않게 구분한다. */
export type RecordRead = (tool: string, args: Record<string, unknown>, name: string) => Promise<unknown>;

export interface RecordClock {
  now?: () => number;
  /** 주기 확인을 등록하고 해제 함수를 돌려준다. 기본은 1분마다. */
  every?: (check: () => Promise<void>) => () => void;
  onError?: (message: string) => void;
}

const CHECK_MS = 60_000;

function pickPath(obj: unknown, dotted: string): unknown {
  return dotted.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}

function cell(v: unknown): string {
  if (v === undefined || v === null) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** at("HH:MM", 로컬) 기준 t 이후 첫 시각. */
function nextAt(t: number, at: string): number {
  const [h, m] = at.split(":").map(Number);
  const d = new Date(t);
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= t) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** 팩의 records를 앱이 켜져 있는 동안만 돌린다. 놓친 회차는 채우지 않는다. 돌려준 함수로 멈춘다. */
export function startRecords(ws: string, records: PackRecord[], read: RecordRead, clock: RecordClock = {}): () => void {
  const now = clock.now ?? Date.now;
  const every = clock.every ?? ((fn) => { const h = setInterval(() => void fn(), CHECK_MS); return () => clearInterval(h); });
  const start = now();
  const due = new Map(records.map((r) => [r.name, r.at ? nextAt(start, r.at) : start + parseEvery(r.every)!]));

  async function run(r: PackRecord, t: number) {
    const file = path.join(ws, ".gaon/records", `${r.name}.csv`);
    const cols = Object.keys(r.pick);
    const result = await read(r.tool, r.args ?? {}, r.name);
    await mkdir(path.dirname(file), { recursive: true });
    const exists = await stat(file).then(() => true, () => false);
    const row = [new Date(t).toISOString(), ...cols.map((c) => cell(pickPath(result, r.pick[c])))].join(",");
    await appendFile(file, `${exists ? "" : ["ts", ...cols].join(",") + "\n"}${row}\n`);
  }

  return every(async () => {
    const t = now();
    for (const r of records) {
      const at = due.get(r.name)!;
      if (t < at) continue;
      // 놓친 회차는 건너뛰고 다음 예정 시각만 앞으로 민다.
      const step = parseEvery(r.every)!;
      due.set(r.name, r.at ? nextAt(t, r.at) : at + Math.ceil((t - at + 1) / step) * step);
      await run(r, t).catch((e) => clock.onError?.(`기록 ${r.name} 실패: ${e instanceof Error ? e.message : String(e)}`));
    }
  });
}
