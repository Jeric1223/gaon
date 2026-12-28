// 크기 값 검증(dimension)과 시작 시 ^L은 ruri(MIT, justin06lee) server/terminal.ts에서 가져왔다.
import path from "node:path";
import { spawn as spawnNodePty } from "node-pty";
import type { ChatSettings } from "../../shared/protocol";
import { Scrollback } from "./scrollback";

/**
 * 워크스페이스 폴더에서 도는 실제 셸들. 연결 하나가 하나씩 가진다.
 * node-pty로 pty를 직접 연다(Orca와 같은 방식). 입출력과 창 크기 변경이 중간 프로세스 없이 셸에 바로 닿는다.
 */

/** 화면이 다시 붙을 때(워크스페이스 전환 등) 돌려줄 출력 양. */
const SCROLLBACK = 200_000;

export interface TerminalEvents {
  onData(termId: string, data: string): void;
  /** 셸이 스스로 끝났을 때만(exit, ^D). close로 끝낸 셸은 알리지 않는다. code: 종료 코드(신호로 끝났으면 없음). */
  onExit(termId: string, code?: number): void;
}

/** node-pty의 IPty 중 쓰는 부분. bun에서는 node-pty가 동작하지 않아 테스트는 파이프로 도는 가짜를 넣는다. */
export interface Pty {
  /** 앞에서 도는 명령 이름(node-pty). 테스트용 파이프에는 없다. */
  readonly process?: string;
  onData(cb: (data: string) => void): unknown;
  onExit(cb: (e: { exitCode?: number }) => void): unknown;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}
export type SpawnPty = (file: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; cols: number; rows: number }) => Pty;

const nodePty: SpawnPty = (file, args, { cwd, env, cols, rows }) => spawnNodePty(file, args, { name: "xterm-256color", cwd, env, cols, rows });

/** 크기 값: 1~1000 정수가 아니면 기본값. */
export function dimension(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1000 ? value : fallback;
}

/** 셸 대신 돌릴 명령. file은 PATH에서 찾는다. */
export interface Command {
  file: string;
  args: string[];
}

/**
 * 터미널 탭에서 돌릴 Claude Code. 셸을 거치지 않고 바로 띄워 .zshrc를 읽는 시간(nvm·compinit 등)을 건너뛴다.
 * PATH는 서버가 시작할 때 로그인 셸에서 받아 둔다(loginPath.ts).
 * session은 탭이 정한 세션 id(UUID). 기록이 있으면(started) 이어 열고, 없으면 그 id로 새로 시작해 앱을 다시 켤 때 이어 열 수 있게 한다.
 * opts는 채팅과 같은 조건으로 띄우기 위한 시작 옵션.
 */
export function agentCommand(session?: string, started = false, opts: AgentOptions = {}): Command {
  const flags = agentFlags(opts);
  if (session === undefined) return { file: "claude", args: flags };
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(session)) throw new Error("세션 id 형식이 아닙니다");
  return { file: "claude", args: [started ? "--resume" : "--session-id", session, ...flags] };
}

export interface AgentOptions {
  settings?: ChatSettings;
  /** 사용자·폴더에 등록된 MCP 서버를 쓰지 않는다(채팅과 같은 조건). */
  strictMcp?: boolean;
  /** 믿을 수 없는 폴더(고른 가지의 worktree). 프로젝트 설정·훅을 읽지 않는다. */
  untrusted?: boolean;
}

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const MODES = ["default", "acceptEdits", "plan", "bypassPermissions"];

/** 웹소켓으로 받은 값이 다른 옵션으로 읽히지 않게 형식을 확인한다. */
function agentFlags({ settings = {}, strictMcp, untrusted }: AgentOptions): string[] {
  const { model, effort, permissionMode } = settings;
  if (model && !/^[A-Za-z0-9][\w.:/@[\]-]*$/.test(model)) throw new Error("모델 이름 형식이 아닙니다");
  if (effort && !EFFORTS.includes(effort)) throw new Error(`알 수 없는 추론 강도: ${effort}`);
  if (permissionMode && !MODES.includes(permissionMode)) throw new Error(`알 수 없는 권한 모드: ${permissionMode}`);
  return [
    ...(model && model !== "default" ? ["--model", model] : []),
    ...(effort ? ["--effort", effort] : []),
    ...(permissionMode ? ["--permission-mode", permissionMode] : []),
    ...(untrusted ? ["--setting-sources", "user"] : []),
    ...(strictMcp || untrusted ? ["--strict-mcp-config"] : []),
  ];
}

interface Shell {
  workspaceId: string;
  cwd: string;
  pty: Pty;
  buffer: Scrollback;
  exited: Promise<void>;
}

export class Terminals {
  private readonly shells = new Map<string, Shell>();

  /** shell·spawnPty: 테스트에서 rc 파일 영향 없는 셸과 가짜 pty를 쓰려고 받는다. */
  constructor(
    private readonly events: TerminalEvents,
    private readonly shell = process.env["SHELL"] ?? "/bin/zsh",
    private readonly spawnPty: SpawnPty = nodePty,
  ) {}

  has(termId: string): boolean {
    return this.shells.has(termId);
  }

  /** dir 안에서 띄운 터미널이 있는가. except의 터미널은 빼고 본다. */
  usesDir(dir: string, except?: ReadonlySet<string>): boolean {
    return [...this.shells].some(([id, s]) => !except?.has(id) && (s.cwd === dir || s.cwd.startsWith(dir + path.sep)));
  }

  /** 그 터미널이 dir 안에서 떴는가. */
  runsIn(termId: string, dir: string): boolean {
    const cwd = this.shells.get(termId)?.cwd;
    return cwd === dir || !!cwd?.startsWith(dir + path.sep);
  }

  /** 셸 말고 다른 명령이 앞에서 도는 터미널 수. 프롬프트에서 쉬는 셸은 닫아도 잃는 것이 없어 세지 않는다. */
  busyCount(): number {
    const idle = path.basename(this.shell);
    return [...this.shells.values()].filter((s) => s.pty.process?.replace(/^-/, "") !== idle).length;
  }

  /**
   * 셸을 띄운다(run을 주면 셸 대신 그 명령). 이미 떠 있으면 크기만 맞추고 그동안의 출력을 돌려준다(새로 띄웠으면 빈 문자열).
   * run은 서버가 만든 명령만 넘긴다(agentCommand). 사용자 입력을 그대로 넣지 않는다.
   */
  open(termId: string, workspaceId: string, cwd: string, cols: number, rows: number, run?: Command): string {
    cols = dimension(cols, 80);
    rows = dimension(rows, 24);
    const running = this.shells.get(termId);
    if (running) {
      this.resize(termId, cols, rows);
      return running.buffer.read();
    }
    const env = {
      ...process.env,
      TERM: "xterm-256color",
      COLORTERM: "truecolor",
      // 좁은 패널에서 화면을 차지하는 pager는 갇히기 쉽다. git 등은 출력만 하고 끝내게 한다.
      GIT_PAGER: "cat",
      PAGER: "cat",
    };
    const [file, args] = run ? [run.file, run.args] : [this.shell, ["-il"]];
    let pty: Pty;
    try {
      pty = this.spawnPty(file, args, { cwd, env, cols, rows });
    } catch {
      throw new Error(`${file}을(를) 실행하지 못했습니다`);
    }
    let done = () => {};
    const exited = new Promise<void>((r) => (done = r));
    const entry: Shell = { workspaceId, cwd, pty, buffer: new Scrollback(SCROLLBACK), exited };
    this.shells.set(termId, entry);
    pty.onData((text) => {
      entry.buffer.push(text);
      this.events.onData(termId, text);
    });
    pty.onExit(({ exitCode }) => {
      done();
      // close로 지운 셸이거나, 같은 id로 새로 띄운 셸이면 알리지 않는다.
      if (this.shells.get(termId) !== entry) return;
      this.shells.delete(termId);
      this.events.onExit(termId, exitCode);
    });
    // 로그인 셸의 시작 배너가 작은 패널을 채우지 않도록 ^L로 화면을 지운다(키 입력이라 스크롤백에 남지 않는다).
    if (!run) setTimeout(() => this.write(termId, "\x0c"), 700);
    return "";
  }

  write(termId: string, data: string): void {
    this.shells.get(termId)?.pty.write(data);
  }

  resize(termId: string, cols: number, rows: number): void {
    this.shells.get(termId)?.pty.resize(dimension(cols, 80), dimension(rows, 24));
  }

  close(termId: string): void {
    const shell = this.shells.get(termId);
    if (!shell) return;
    this.shells.delete(termId);
    shell.pty.kill();
  }

  /** 닫고 프로세스가 끝날 때까지 기다린다. 2초 안에 끝나지 않으면 강제로 끝낸다(같은 세션을 둘이 쓰지 않게). */
  async closeAndWait(termId: string): Promise<void> {
    const shell = this.shells.get(termId);
    if (!shell) return;
    this.close(termId);
    const force = setTimeout(() => shell.pty.kill("SIGKILL"), 2000);
    let giveUp: ReturnType<typeof setTimeout>;
    await Promise.race([shell.exited, new Promise<void>((r) => (giveUp = setTimeout(r, 4000)))]);
    clearTimeout(force);
    clearTimeout(giveUp!);
  }

  closeWorkspace(workspaceId: string): void {
    for (const [termId, shell] of this.shells) if (shell.workspaceId === workspaceId) this.close(termId);
  }

  /** 모두 끝내고, 프로세스가 실제로 끝나면(최대 2초) 풀린다. */
  async closeAll(): Promise<void> {
    const exited = [...this.shells.values()].map((s) => s.exited);
    for (const termId of [...this.shells.keys()]) this.close(termId);
    // 종료 신호를 무시하는 프로세스 때문에 정리가 멈추지 않게 2초까지만 기다린다.
    let timer: ReturnType<typeof setTimeout>;
    await Promise.race([Promise.all(exited), new Promise<void>((r) => (timer = setTimeout(r, 2000)))]);
    clearTimeout(timer!);
  }
}
