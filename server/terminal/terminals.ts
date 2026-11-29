// expect로 pty를 여는 부분(expectScript·dimension·크기 변경 제어열·시작 시 ^L)은 ruri(MIT, justin06lee) server/terminal.ts에서 가져왔다.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { Scrollback } from "./scrollback";

/**
 * 워크스페이스 폴더에서 도는 실제 셸들. 연결 하나가 하나씩 가진다.
 *
 * macOS 기본 `expect`가 pty를 열고 로그인 셸을 그 위에서 돌린다. node-pty 같은 네이티브 모듈 없이
 * 프롬프트·색·`isatty`가 제대로 동작한다. expect가 없으면 파이프로 돌린다(명령은 되지만 터미널은 아님).
 * 창 크기 변경은 입력 스트림에 끼운 제어열을 expect가 가로채 stty로 반영한다. 셸은 이 제어열을 보지 못한다.
 */

const EXPECT = "/usr/bin/expect";
/** 화면이 다시 붙을 때(워크스페이스 전환 등) 돌려줄 출력 양. */
const SCROLLBACK = 200_000;

export interface TerminalEvents {
  onData(termId: string, data: string): void;
  /** 셸이 스스로 끝났을 때만(exit, ^D). close로 끝낸 셸은 알리지 않는다. */
  onExit(termId: string): void;
}

/** 크기 값을 Tcl에 넣어도 안전하게: 1~1000 정수가 아니면 기본값. */
export function dimension(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1000 ? value : fallback;
}

function resizeSequence(cols: number, rows: number): string {
  return `\x00R${cols}x${rows}\x00`;
}

/** 터미널 탭에서 돌릴 Claude Code 명령. resume은 셸·Tcl에 그대로 들어가므로 영숫자·-·_만 받는다. */
export function agentCommand(resume?: string): string {
  if (resume === undefined) return "exec claude";
  if (!/^[\w-]{1,100}$/.test(resume)) throw new Error("세션 id 형식이 아닙니다");
  return `exec claude --resume ${resume}`;
}

function expectScript(shell: string, cols: number, rows: number, run?: string): string {
  // 셸이 첫 프롬프트를 실제 크기로 그리도록 spawn 전에 크기를 정한다.
  // run은 로그인 셸(-l)로 돌려 rc의 PATH(~/.local/bin 등)를 그대로 쓴다. Tcl 중괄호 안이라 치환되지 않는다.
  return [
    `set stty_init "rows ${rows} columns ${cols}"`,
    run === undefined ? `spawn -noecho ${shell} -il` : `spawn -noecho ${shell} -ilc {${run}}`,
    `interact {`,
    `  -re "\\x00R(\\[0-9]+)x(\\[0-9]+)\\x00" {`,
    `    stty rows $interact_out(2,string) columns $interact_out(1,string) < $spawn_out(slave,name)`,
    `  }`,
    `}`,
  ].join("\n");
}

interface Shell {
  workspaceId: string;
  child: ChildProcess;
  buffer: Scrollback;
  pty: boolean;
}

export class Terminals {
  private readonly shells = new Map<string, Shell>();

  /** shell: 테스트에서 rc 파일 영향 없는 셸을 쓰려고 받는다. */
  constructor(
    private readonly events: TerminalEvents,
    private readonly shell = process.env["SHELL"] ?? "/bin/zsh",
  ) {}

  has(termId: string): boolean {
    return this.shells.has(termId);
  }

  /**
   * 셸을 띄운다(run을 주면 셸 대신 그 명령). 이미 떠 있으면 크기만 맞추고 그동안의 출력을 돌려준다(새로 띄웠으면 빈 문자열).
   * run은 서버가 만든 문자열만 넘긴다(agentCommand). 사용자 입력을 그대로 넣지 않는다.
   */
  open(termId: string, workspaceId: string, cwd: string, cols: number, rows: number, run?: string): string {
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
      COLUMNS: String(cols),
      LINES: String(rows),
      // 좁은 패널에서 화면을 차지하는 pager는 갇히기 쉽다. git 등은 출력만 하고 끝내게 한다.
      GIT_PAGER: "cat",
      PAGER: "cat",
    };
    const pty = existsSync(EXPECT);
    const child = pty
      ? spawn(EXPECT, ["-c", expectScript(this.shell, cols, rows, run)], { cwd, env })
      : spawn(this.shell, run === undefined ? ["-i"] : ["-ilc", run], { cwd, env });
    const entry: Shell = { workspaceId, child, buffer: new Scrollback(SCROLLBACK), pty };
    this.shells.set(termId, entry);

    const decoder = new StringDecoder("utf8");
    const push = (chunk: Buffer) => {
      const text = decoder.write(chunk);
      if (!text) return;
      entry.buffer.push(text);
      this.events.onData(termId, text);
    };
    child.stdout?.on("data", push);
    child.stderr?.on("data", push);
    const ended = () => {
      // close로 지운 셸이거나, 같은 id로 새로 띄운 셸이면 알리지 않는다.
      if (this.shells.get(termId) !== entry) return;
      this.shells.delete(termId);
      this.events.onExit(termId);
    };
    child.on("error", ended);
    child.on("exit", ended);
    // 로그인 셸의 시작 배너가 작은 패널을 채우지 않도록 ^L로 화면을 지운다(키 입력이라 스크롤백에 남지 않는다).
    if (pty && run === undefined) setTimeout(() => this.write(termId, "\x0c"), 700);
    return "";
  }

  write(termId: string, data: string): void {
    this.shells.get(termId)?.child.stdin?.write(data);
  }

  resize(termId: string, cols: number, rows: number): void {
    const shell = this.shells.get(termId);
    if (!shell?.pty) return;
    shell.child.stdin?.write(resizeSequence(dimension(cols, 80), dimension(rows, 24)));
  }

  close(termId: string): void {
    const shell = this.shells.get(termId);
    if (!shell) return;
    this.shells.delete(termId);
    shell.child.kill();
  }

  closeWorkspace(workspaceId: string): void {
    for (const [termId, shell] of this.shells) if (shell.workspaceId === workspaceId) this.close(termId);
  }

  closeAll(): void {
    for (const termId of [...this.shells.keys()]) this.close(termId);
  }
}
