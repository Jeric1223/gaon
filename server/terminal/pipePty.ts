import { spawn } from "node:child_process";
import type { SpawnPty } from "./terminals";

/**
 * pty 없이 파이프로 프로세스를 돌리는 Pty. bun에서는 node-pty가 fd를 일찍 닫아 동작하지 않으므로 bun 테스트에서만 쓴다.
 * 명령 실행·출력·종료는 같지만 터미널이 아니라 크기 변경은 하지 않는다.
 */
export const pipePty: SpawnPty = (file, args, { cwd, env }) => {
  const child = spawn(file, args, { cwd, env });
  return {
    onData(cb) {
      child.stdout.setEncoding("utf8").on("data", cb);
      child.stderr.setEncoding("utf8").on("data", cb);
    },
    onExit(cb) {
      child.on("exit", (code) => cb(code === null ? {} : { exitCode: code }));
    },
    write: (data) => void child.stdin.write(data),
    resize: () => {},
    // node-pty처럼 SIGHUP을 보낸다. 대화형 셸은 SIGTERM을 무시한다.
    kill: () => void child.kill("SIGHUP"),
  };
};
