// 가온 worktree의 변경을 비교하고, 사용자가 누른 것만 합친다. 분업의 하위 작업과 비서의 worktree 목표가 함께 쓴다.
// 부르는 곳은 화면의 비교·합치기 메시지뿐이다(모델의 도구나 비서의 말로는 오지 않는다).
import type { Merged as MergedMark, SquadCompare } from "../shared/protocol";
import { compareSquadTask, mergeSquadTask, type Target } from "./git/squadMerge";
import { root as gitRoot } from "./git/status";
import { listWorktrees } from "./git/worktree";
import { activeRewinds, activeTurns, overlaps } from "./rewind";

export interface CompareAnswer {
  view?: SquadCompare;
  error?: string;
  notice?: string;
}

export interface MergeRequest {
  /** 화면이 비교에서 본 것. 웹소켓으로 온 값이라 검증하고 쓴다. */
  seen: unknown;
  /** 합치기 커밋에 적을 이름. */
  name: string;
  /** 전에 합친 기록. */
  merged?: MergedMark;
  /** 합칠 저장소(top)에서 목표가 돌고 있는가. */
  goalIn(top: string): Promise<boolean>;
  /** 합쳤다고 적는다. */
  mark(merged: MergedMark): Promise<void>;
}

/** 가온 worktree <name>과 그 가지. worktree를 지웠으면 가지만 본다. */
export async function worktreeTarget(dir: string, root: string, name: string, kind?: Target["kind"]): Promise<Target> {
  const worktree = (await listWorktrees(dir, root)).find((x) => x.name === name)?.path;
  return { dir, branch: `gaon/${name}`, ...(worktree && { worktree }), ...(kind && { kind }) };
}

/** merge를 주면 먼저 합치고, 어느 쪽이든 지금의 비교를 돌려준다. */
export async function compareOrMerge(target: Target, merge?: MergeRequest): Promise<CompareAnswer> {
  let error: string | undefined;
  let notice: string | undefined;
  if (merge) {
    let committed = false;
    try {
      notice = await mergeLocked(target, merge, () => (committed = true));
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      if (committed) error += `\n\n커밋하지 않았던 변경은 ${target.branch}에 커밋해 두었고 그대로 남아 있습니다. 다시 비교해 합칠 수 있습니다.`;
    }
  }
  const view = await compareSquadTask(target).catch((e: Error) => {
    error ??= e.message;
    return undefined;
  });
  return { ...(view && { view }), ...(error && { error }), ...(notice && { notice }) };
}

async function mergeLocked(target: Target, { seen: raw, name, merged: before, goalIn, mark }: MergeRequest, committed: () => void): Promise<string> {
  const seen = raw as SquadCompare | undefined;
  if (!seen || [seen.into, seen.head, seen.tip, seen.tree].some((v) => typeof v !== "string")) throw new Error("확인한 내용이 없습니다. 다시 비교해 주세요");
  const top = await gitRoot(target.dir);
  const dirs = [top, ...(target.worktree ? [target.worktree] : [])];
  if (dirs.some((d) => overlaps(activeTurns, d))) throw new Error(`현재 폴더나 ${target.kind === "비서" ? "목표" : "하위 작업"}의 채팅이 응답 중입니다. 끝난 뒤에 합쳐 주세요`);
  if (dirs.some((d) => overlaps(activeRewinds, d))) throw new Error("이 폴더의 파일을 바꾸는 중입니다. 잠시 뒤에 다시 눌러 주세요");
  // 확인과 잠금 사이에 await가 없어 겹쳐 온 요청은 하나만 지나간다. 잠근 동안에는 그 폴더의 채팅도 보내지 못한다.
  const locks = dirs.map((cwd) => ({ cwd }));
  for (const lock of locks) activeRewinds.add(lock);
  try {
    if (await goalIn(top)) throw new Error("이 폴더에서 목표가 진행 중입니다. 목표를 멈춘 뒤에 합쳐 주세요");
    if (before && before.tree === seen.tree) throw new Error(`이미 ${before.into}에 합쳤습니다`);
    const merged = await mergeSquadTask(target, name, seen, committed);
    await mark({ into: merged.into, commit: merged.commit, tree: merged.tree });
    return merged.warning ?? `${merged.into}에 합쳤습니다`;
  } finally {
    for (const lock of locks) activeRewinds.delete(lock);
  }
}
