// 작업 보드 점검용 자료: 두 프로젝트와 없어진 폴더에 걸친 목표·분업. 메모리 저장소에만 넣는다.
import { mkdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { ProjectStore } from "../../server/chief/projects";
import type { GoalStore, SquadStore } from "../../server/goal/store";
import type { Goal, GoalStatus } from "../../shared/protocol";

export async function seedBoard(goals: GoalStore, squads: SquadStore, projects: ProjectStore): Promise<void> {
  const make = async (name: string) => {
    await mkdir(path.join(homedir(), name), { recursive: true });
    return realpath(path.join(homedir(), name));
  };
  const alpha = await make("board-alpha");
  const beta = await make("board-beta");
  const worktree = await make("board-beta-wt");
  await projects.touch(alpha);
  await projects.touch(beta);
  const start = Date.now() - 3_600_000;
  let n = 0;
  const put = (id: string, dir: string, status: GoalStatus, text: string, extra: Partial<Goal> = {}) =>
    goals.put({ id, workspaceId: dir, chatId: `old-${id}`, cwd: dir, text, autonomy: "ask-user", model: "sonnet", step: 1, maxSteps: 10, costUsd: 0.5, status, log: [], createdAt: start, updatedAt: start + ++n * 1000, ...extra });
  for (let i = 0; i < 22; i++) await put(`done${i}`, alpha, "done", `끝난 일 ${i}`);
  await put("failed", alpha, "failed", "실패한 일", { pauseReason: "비용 상한" });
  await put("scheduled", alpha, "scheduled", "예약한 일");
  await put("running", alpha, "running", "도는 일", { log: [{ at: start, step: 1, action: "instruct", note: "테스트를 고치는 중" }] });
  await put("waiting", beta, "waiting-user", "결제 붙이기", { question: "어느 결제사를 쓸까요?" });
  await put("paused", beta, "paused", "멈춘 일", { pauseReason: "사용량 한도" });
  await put("gone", path.join(path.dirname(alpha), "board-gone"), "paused", "없어진 폴더의 일");
  await put("review", beta, "done", "검토할 일", { workDir: worktree });
  await squads.put({
    id: "squad", workspaceId: beta, text: "나눠서 하기", maxParallel: 2, costUsd: 0.1, status: "done", createdAt: start, updatedAt: start,
    tasks: [{ id: "one", name: "하위작업", text: "첫째", goalId: "review", chatId: "old-review", status: "done" }],
  });
}
