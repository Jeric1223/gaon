import { execFile } from "node:child_process";
import path from "node:path";
import { root, run } from "./status";

// 올리기·커밋은 사용자가 직접 누른 쓰기라 터미널에서 git을 칠 때와 같게 돈다: filter(git-lfs 등)·훅을 막지 않는다.
// 경로는 패턴이 아니라 글자 그대로 본다(--literal-pathspecs).
const ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
// 커밋 훅(lint 등)이 오래 걸릴 수 있다.
const TIMEOUT = 60_000;
// AI 커밋 메시지에 넘기는 diff 한도.
const MAX_DIFF = 24 * 1024;

const write = (cwd: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile("git", ["-c", "core.quotePath=false", "--literal-pathspecs", ...args], { cwd, env: ENV, timeout: TIMEOUT, encoding: "utf8" }, (err, out, errOut) =>
      // "nothing to commit"처럼 이유를 stdout에 쓰는 경우도 있다.
      err ? reject(new Error((errOut || out).trim() || err.message)) : resolve(out),
    ),
  );

/** paths(저장소 루트 기준)를 올리거나(stage=true) 내린다. */
export async function gitStage(dir: string, paths: string[], stage: boolean) {
  const top = await root(dir);
  for (const p of paths) {
    if (path.isAbsolute(p) || !path.resolve(top, p).startsWith(top + path.sep)) throw new Error("저장소 밖 경로입니다");
  }
  if (stage) return void (await write(top, ["add", "-A", "--", ...paths]));
  const hasHead = await run(top, ["rev-parse", "--verify", "HEAD"]).then(
    () => true,
    () => false,
  );
  // 첫 커밋 전에는 되돌아갈 HEAD가 없어 index에서 빼기만 한다.
  await write(top, hasHead ? ["restore", "--staged", "--", ...paths] : ["rm", "--cached", "-q", "-r", "--", ...paths]);
}

/** 올린 변경을 message로 커밋한다. */
export async function gitCommit(dir: string, message: string) {
  if (!message.trim()) throw new Error("커밋 메시지가 비었습니다");
  await write(await root(dir), ["commit", "-m", message]);
}

/** AI 커밋 메시지용 재료: 올린 변경의 diff(길면 앞부분)와 최근 커밋 제목(말투를 맞추려고). */
export async function stagedSummary(dir: string): Promise<{ diff: string; recent: string[] }> {
  const top = await root(dir);
  const diff = await run(top, ["diff", "--cached", "--no-color", "--no-ext-diff", "--no-textconv", "--stat", "--patch", "-U2"]);
  const recent = await run(top, ["log", "-8", "--format=%s"]).then(
    (out) => out.split("\n").filter(Boolean),
    () => [],
  );
  return { diff: diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n…(잘림)` : diff, recent };
}
