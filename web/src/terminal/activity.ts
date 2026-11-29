/**
 * 터미널 탭 상태 점을 출력만 보고 추정한다. 셸이 상태를 알려 주지 않으므로
 * 출력이 계속 나오면 응답 중, 멈춘 끝이 질문이면 입력 대기로 본다.
 */
export type TermStatus = "working" | "waiting" | "idle";

/** 마지막 출력 뒤 이만큼 조용하면 응답이 끝난 것으로 본다. */
export const BUSY_MS = 1500;
/** 입력 뒤 이 안에 오는 출력은 타이핑 에코로 본다. */
const ECHO_MS = 150;
const TAIL = 400;
// Claude Code 승인 질문(Do you want to …, ❯ 1. Yes)과 일반 y/n 프롬프트.
const WAITING = /do you want to|❯\s*1\.|\(y\/n\)|\[y\/n\]/i;
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)/g;

export class TermActivity {
  private lastInput = -Infinity;
  private lastOutput = -Infinity;
  private tail = "";

  onInput(now: number): void {
    this.lastInput = now;
    // 사용자가 답했으니 화면 끝의 질문은 더 이상 대기 신호가 아니다.
    this.tail = "";
  }

  onData(data: string, now: number, replay = false): void {
    if (replay) return;
    this.tail = (this.tail + data.replace(ANSI, "")).slice(-TAIL);
    if (now - this.lastInput >= ECHO_MS) this.lastOutput = now;
  }

  status(now: number): TermStatus {
    if (now - this.lastOutput < BUSY_MS) return "working";
    return WAITING.test(this.tail) ? "waiting" : "idle";
  }
}
