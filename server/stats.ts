import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface PsRow {
  pid: number;
  ppid: number;
  cpu: number;
  rssKb: number;
}

/** `ps -A -o pid=,ppid=,%cpu=,rss=` 출력을 읽는다. 숫자 네 개가 아닌 줄은 버린다. */
export function parsePs(out: string): PsRow[] {
  return out.split("\n").flatMap((line) => {
    const f = line.trim().split(/\s+/).map(Number);
    return f.length === 4 && f.every(Number.isFinite) ? [{ pid: f[0]!, ppid: f[1]!, cpu: f[2]!, rssKb: f[3]! }] : [];
  });
}

/** root와 그 자손 프로세스의 CPU(%)·메모리(MB) 합계. */
export function treeUsage(rows: PsRow[], root: number): { cpu: number; memMb: number } {
  const kids = new Map<number, PsRow[]>();
  for (const r of rows) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r]);
  let cpu = 0;
  let kb = 0;
  const stack = rows.filter((r) => r.pid === root);
  while (stack.length) {
    const r = stack.pop()!;
    cpu += r.cpu;
    kb += r.rssKb;
    stack.push(...(kids.get(r.pid) ?? []));
  }
  return { cpu: Math.round(cpu * 10) / 10, memMb: Math.round(kb / 1024) };
}

/** 앱 전체 사용량. 서버는 Electron 메인 프로세스 안에서 돌므로 그 아래(화면·GPU·터미널)가 모두 들어간다. */
export async function appStats(): Promise<{ cpu: number; memMb: number }> {
  const { stdout } = await run("ps", ["-A", "-o", "pid=,ppid=,%cpu=,rss="], { timeout: 5000 });
  return treeUsage(parsePs(stdout), process.pid);
}
