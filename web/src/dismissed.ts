import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { Goal, ServerMsg, Squad } from "../../shared/protocol";
import { latestSquad } from "./squad";

/** 끝난 것만 닫을 수 있다. 도는 중·일시정지·답 대기·승인 대기는 아니다. */
export const goalFinished = (g: Pick<Goal, "status">) => g.status === "done" || g.status === "stopped" || g.status === "failed";
export const squadFinished = (s: Pick<Squad, "status">) => s.status === "done" || s.status === "partial" || s.status === "stopped" || s.status === "failed";

/** 닫은 띠. 값은 그것의 워크스페이스다(목록을 받은 폴더의 것만 정리한다). 기록은 서버에 그대로 있다. */
interface Dismissed {
  goals: Record<string, string>;
  squads: Record<string, string>;
  /** 워크스페이스별로 기록에서 다시 연 분업. over는 열 때의 최신 분업이라, 새 분업이 생기면 효력이 없다. */
  opened: Record<string, { id: string; over: string }>;
  closeGoal(goal: Goal): void;
  reopenGoal(id: string): void;
  closeSquad(squad: Squad): void;
  reopenSquad(squad: Squad, latestId: string): void;
  /** 서버에서 온 목표·분업에 맞춘다. 다시 도는 것은 닫음을 풀고, 목록에 더는 없는 것은 지운다. */
  sync(m: ServerMsg): void;
}

// 테스트(bun)에는 localStorage가 없다. 없으면 저장하지 않는다.
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const without = <T>(map: Record<string, T>, key: string): Record<string, T> => {
  if (!(key in map)) return map;
  const { [key]: _, ...rest } = map;
  return rest;
};

/** 지울 것이 없으면 같은 객체를 돌려준다. */
const keepOnly = (map: Record<string, string>, keep: (id: string, workspaceId: string) => boolean) => {
  const next = Object.entries(map).filter(([id, w]) => keep(id, w));
  return next.length === Object.keys(map).length ? map : Object.fromEntries(next);
};

export const useDismissed = create<Dismissed>()(
  persist(
    (set, get) => ({
      goals: {},
      squads: {},
      opened: {},
      closeGoal: (g) => {
        if (goalFinished(g)) set((s) => ({ goals: { ...s.goals, [g.id]: g.workspaceId } }));
      },
      reopenGoal: (id) => set((s) => ({ goals: without(s.goals, id) })),
      closeSquad: (q) => {
        if (squadFinished(q)) set((s) => ({ squads: { ...s.squads, [q.id]: q.workspaceId }, opened: without(s.opened, q.workspaceId) }));
      },
      reopenSquad: (q, latestId) => set((s) => ({ squads: without(s.squads, q.id), opened: { ...s.opened, [q.workspaceId]: { id: q.id, over: latestId } } })),
      sync: (m) => {
        const { goals, squads } = get();
        const next: { goals?: Record<string, string>; squads?: Record<string, string> } = {};
        if (m.type === "goal.update" && !goalFinished(m.goal)) next.goals = without(goals, m.goal.id);
        if (m.type === "squad.update" && !squadFinished(m.squad)) next.squads = without(squads, m.squad.id);
        if (m.type === "goal.list") {
          const closable = new Set(m.goals.filter(goalFinished).map((g) => g.id));
          next.goals = keepOnly(goals, (id, w) => w !== m.workspaceId || closable.has(id));
        }
        if (m.type === "squad.list") {
          const closable = new Set(m.squads.filter(squadFinished).map((q) => q.id));
          next.squads = keepOnly(squads, (id, w) => w !== m.workspaceId || closable.has(id));
        }
        if ((next.goals && next.goals !== goals) || (next.squads && next.squads !== squads)) set(next);
      },
    }),
    {
      name: "gaon.dismissed",
      storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)),
      partialize: (s) => ({ goals: s.goals, squads: s.squads, opened: s.opened }),
    },
  ),
);

/**
 * 워크스페이스의 분업 띠에 보일 것. 최신 분업이 기준이고, 닫았다고 그 전 것으로 넘어가지 않는다.
 * 기록에서 다시 연 것은 최신 분업이 끝나 있는 동안 그 자리에 보인다.
 */
export function shownSquad(list: Squad[] | undefined, opened: { id: string; over: string } | undefined, closed: Record<string, string>): Squad | undefined {
  const latest = latestSquad(list);
  if (!latest) return undefined;
  const squad = squadFinished(latest) && opened?.over === latest.id ? (list?.find((q) => q.id === opened.id) ?? latest) : latest;
  return squadFinished(squad) && squad.id in closed ? undefined : squad;
}
