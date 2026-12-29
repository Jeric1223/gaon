import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** lsof -F 출력(p<pid> 줄 뒤에 그 프로세스의 n<이름> 줄)을 pid별 이름 목록으로 읽는다. */
function byPid(out: string): Map<string, string[]> {
  const m = new Map<string, string[]>();
  let names: string[] = [];
  for (const line of out.split("\n")) {
    if (line.startsWith("p")) m.set(line.slice(1), (names = []));
    else if (line.startsWith("n")) names.push(line.slice(1));
  }
  return m;
}

/** dir 안에서 실행 중인 프로세스가 열어 둔 TCP 포트. lsof가 없거나 열린 게 없으면 빈 목록(읽기 전용). */
export async function listPorts(dir: string): Promise<number[]> {
  // lsof는 고른 pid 하나만 그사이 끝나도 결과를 내고 종료 코드 1을 준다. 실패해도 나온 만큼은 읽는다.
  // 설치한 앱에는 LANG이 없어 lsof가 한글 경로를 \x.. 로 바꿔 낸다. UTF-8로 정해 받는다.
  const lsof = (args: string[]) => run("lsof", args, { timeout: 5000, env: { ...process.env, LC_ALL: "en_US.UTF-8" } }).then((r) => byPid(r.stdout), (e: { stdout?: string }) => byPid(e.stdout ?? ""));
  const listening = await lsof(["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]);
  if (!listening.size) return [];
  const cwds = await lsof(["-a", "-d", "cwd", "-p", [...listening.keys()].join(","), "-Fpn"]);
  const ports = [...listening].flatMap(([pid, names]) => {
    const cwd = cwds.get(pid)?.[0];
    return cwd === dir || cwd?.startsWith(`${dir}/`) ? names.map((n) => Number(n.slice(n.lastIndexOf(":") + 1))) : [];
  });
  return [...new Set(ports)].sort((a, b) => a - b);
}
