import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** 사이드바에서 워크스페이스 폴더를 묶는 최상위 그룹. 화면 정리용이라 브라우저에만 저장한다. */
type Groups = {
  /** 폴더 경로 → 그룹 이름. 워크스페이스를 닫아도 남아 다시 열면 같은 그룹에 들어간다. */
  groupOf: Record<string, string>;
  folded: string[];
  assign(dir: string, name: string | null): void;
  rename(from: string, to: string): void;
  dissolve(name: string): void;
  toggle(name: string): void;
};

// 테스트(bun)에는 localStorage가 없다. 없으면 저장하지 않는다.
const noStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

export const useGroups = create<Groups>()(
  persist(
    (set) => ({
      groupOf: {},
      folded: [],
      assign: (dir, name) =>
        set((s) => {
          const { [dir]: _, ...others } = s.groupOf;
          const next = name?.trim();
          return { groupOf: next ? { ...others, [dir]: next } : others };
        }),
      rename: (from, to) =>
        set((s) => {
          const next = to.trim();
          if (!next || next === from) return s;
          return {
            groupOf: Object.fromEntries(Object.entries(s.groupOf).map(([dir, n]) => [dir, n === from ? next : n])),
            folded: [...new Set(s.folded.map((n) => (n === from ? next : n)))],
          };
        }),
      dissolve: (name) =>
        set((s) => ({
          groupOf: Object.fromEntries(Object.entries(s.groupOf).filter(([, n]) => n !== name)),
          folded: s.folded.filter((n) => n !== name),
        })),
      toggle: (name) => set((s) => ({ folded: s.folded.includes(name) ? s.folded.filter((n) => n !== name) : [...s.folded, name] })),
    }),
    {
      name: "gaon.groups",
      storage: createJSONStorage(() => (typeof localStorage === "undefined" ? noStorage : localStorage)),
    },
  ),
);

export const groupNames = (groupOf: Record<string, string>): string[] => [...new Set(Object.values(groupOf))].sort((a, b) => a.localeCompare(b, "ko"));

/** 그룹은 이름순, 그룹 안과 그룹 밖의 폴더는 연 순서를 지킨다. */
export function groupedWorkspaces<T extends { dir: string }>(workspaces: T[], groupOf: Record<string, string>) {
  const groups = groupNames(groupOf)
    .map((name) => ({ name, items: workspaces.filter((w) => groupOf[w.dir] === name) }))
    .filter((g) => g.items.length > 0);
  return { groups, rest: workspaces.filter((w) => !groupOf[w.dir]) };
}
